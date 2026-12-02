import type Stripe from 'stripe';
import {
  OrderStatus,
  OrderType,
  RefundStatus,
  TicketStatus,
} from '@troptix/db';
import type { PrismaClient } from '@troptix/db';
import type { Actor } from '../trpc/context';
import type {
  RefundTicketsInput,
  RefundTicketsResult,
} from '../contracts/refunds';
import {
  ConflictError,
  NotFoundError,
  RefundExceedsUnpaidEarningsError,
  RefundRejectedError,
  UnauthorizedError,
} from './_shared/errors';
import { EMAIL_TYPES, enqueueEmail, ticketRefundKey } from './_shared/emails';
import { calculateFeesCents } from './_shared/fees';
import { toCents } from './_shared/organizerMapping';
import {
  lockOrganizationLedger,
  unpaidEarningsCents,
} from './organizer-payouts';
import {
  eventsInScope,
  logPlatformOwnerWrite,
  resolveOrganizerScope,
} from './organizer-scope';

// Check-in still writes the legacy AVAILABLE/NOT_AVAILABLE pair.
export const REFUNDABLE_TICKET_STATUSES: TicketStatus[] = [
  TicketStatus.AVAILABLE,
  TicketStatus.NOT_AVAILABLE,
  TicketStatus.VALID,
  TicketStatus.USED,
];

/**
 * What the buyer gets back for one ticket, which is also exactly what comes
 * off the Organizer's earnings. TropTix keeps its fee unless `refundFee`, and
 * then the Organizer pays it. A priced ticket stored with fees = 0 absorbed
 * its fee, derived the same way the ledger derives it.
 */
export function ticketRefundCents(
  ticket: { subtotalCents: number; feesCents: number },
  refundFee: boolean
): number {
  const absorbed = ticket.feesCents === 0 && ticket.subtotalCents > 0;
  if (absorbed) {
    return refundFee
      ? ticket.subtotalCents
      : Math.max(
          0,
          ticket.subtotalCents - calculateFeesCents(ticket.subtotalCents)
        );
  }
  return ticket.subtotalCents + (refundFee ? ticket.feesCents : 0);
}

function refundStatusOf(stripeStatus: string | null): RefundStatus {
  if (stripeStatus === 'succeeded') return RefundStatus.SUCCEEDED;
  if (stripeStatus === 'failed' || stripeStatus === 'canceled') {
    return RefundStatus.FAILED;
  }
  return RefundStatus.PENDING;
}

function isStripeRejection(err: unknown): boolean {
  const type = (err as { type?: string }).type;
  return type === 'StripeInvalidRequestError' || type === 'StripeCardError';
}

/**
 * Claim first, refund second: the tickets are claimed under the Organization
 * ledger lock before Stripe is called, with the Refund id as the idempotency
 * key. A Stripe rejection releases them. A lost response leaves the Refund
 * PENDING with its tickets claimed, for the `refund.updated` webhook to settle.
 */
export async function refundTickets(
  prisma: PrismaClient,
  stripe: Stripe,
  actor: Actor,
  input: RefundTicketsInput,
  now: Date = new Date()
): Promise<RefundTicketsResult> {
  if (actor.kind !== 'user') {
    throw new UnauthorizedError('Sign in to refund tickets');
  }
  const scope = await resolveOrganizerScope(
    prisma,
    actor,
    input.viewAsOrganizerUserId
  );
  const viaViewAs = scope.userId !== actor.userId;
  const ticketIds = Array.from(new Set(input.ticketIds));

  const order = await prisma.orders.findFirst({
    where: {
      id: input.orderId,
      eventId: input.eventId,
      event: eventsInScope(scope),
    },
    select: {
      id: true,
      status: true,
      type: true,
      stripePaymentId: true,
      event: { select: { organizationId: true } },
      tickets: {
        where: { id: { in: ticketIds } },
        select: {
          id: true,
          status: true,
          refundId: true,
          subtotal: true,
          fees: true,
        },
      },
    },
  });
  if (!order) throw new NotFoundError('Order not found');
  if (
    order.status !== OrderStatus.COMPLETED ||
    order.type !== OrderType.PAID ||
    !order.stripePaymentId
  ) {
    throw new ConflictError('Only paid orders can be refunded');
  }
  if (order.tickets.length !== ticketIds.length) {
    throw new NotFoundError('Ticket not found on this order');
  }
  if (
    order.tickets.some(
      (t) =>
        t.refundId !== null || !REFUNDABLE_TICKET_STATUSES.includes(t.status)
    )
  ) {
    throw new ConflictError('A ticket in this refund was already refunded');
  }

  const amountCents = order.tickets.reduce(
    (sum, t) =>
      sum +
      ticketRefundCents(
        { subtotalCents: toCents(t.subtotal), feesCents: toCents(t.fees) },
        input.refundFee
      ),
    0
  );
  if (amountCents <= 0) {
    throw new ConflictError('These tickets have nothing to refund');
  }

  const organizationId = order.event.organizationId;
  const refund = await prisma.$transaction(async (tx) => {
    await lockOrganizationLedger(tx, organizationId);
    if (!viaViewAs) {
      const unpaid = await unpaidEarningsCents(tx, organizationId, now);
      if (amountCents > unpaid) {
        throw new RefundExceedsUnpaidEarningsError(unpaid, amountCents);
      }
    }
    const created = await tx.refund.create({
      data: {
        orderId: order.id,
        amountCents,
        feeRefunded: input.refundFee,
        reason: input.reason || null,
        issuedByUserId: actor.userId,
      },
      select: { id: true },
    });
    const claimed = await tx.tickets.updateMany({
      where: {
        id: { in: ticketIds },
        orderId: order.id,
        refundId: null,
        status: { in: REFUNDABLE_TICKET_STATUSES },
      },
      data: { refundId: created.id },
    });
    if (claimed.count !== ticketIds.length) {
      throw new ConflictError('A ticket in this refund was already refunded');
    }
    return created;
  });

  let stripeRefund: Stripe.Refund;
  try {
    stripeRefund = await stripe.refunds.create(
      {
        payment_intent: order.stripePaymentId,
        amount: amountCents,
        metadata: { refundId: refund.id, orderId: order.id },
      },
      { idempotencyKey: ticketRefundKey(refund.id) }
    );
  } catch (err) {
    if (!isStripeRejection(err)) throw err;
    await settleRefund(prisma, refund.id, { id: null, status: 'failed' });
    throw new RefundRejectedError((err as Error).message);
  }

  const status = await settleRefund(prisma, refund.id, stripeRefund);
  if (status === RefundStatus.FAILED) {
    throw new RefundRejectedError(
      stripeRefund.failure_reason ?? 'Stripe could not refund this payment'
    );
  }

  logPlatformOwnerWrite(actor, scope, 'refund_tickets', {
    eventId: input.eventId,
    orderId: order.id,
    refundId: refund.id,
  });

  return { refundId: refund.id, status, amountCents };
}

/**
 * Moves a Refund to what Stripe reports, from the refund call or the
 * `refund.updated` webhook, in either order. Each step is a conditional
 * update, so FAILED is final and a stale or repeated answer changes nothing.
 * A failed refund gives its tickets back, scannable again if they were
 * refunded already.
 */
export async function settleRefund(
  prisma: PrismaClient,
  refundId: string,
  stripeRefund: { id: string | null; status: string | null }
): Promise<RefundStatus> {
  const target = refundStatusOf(stripeRefund.status);
  const stripeRefundId = stripeRefund.id ?? undefined;
  return prisma.$transaction(async (tx) => {
    if (target === RefundStatus.SUCCEEDED) {
      const moved = await tx.refund.updateMany({
        where: { id: refundId, status: RefundStatus.PENDING },
        data: { status: RefundStatus.SUCCEEDED, stripeRefundId },
      });
      if (moved.count === 1) {
        await tx.tickets.updateMany({
          where: { refundId },
          data: { status: TicketStatus.REFUNDED },
        });
        const { order } = await tx.refund.findUniqueOrThrow({
          where: { id: refundId },
          select: { order: { select: { email: true } } },
        });
        if (order.email) {
          await enqueueEmail(tx, {
            type: EMAIL_TYPES.ticketRefund,
            subjectId: refundId,
            to: order.email,
            idempotencyKey: ticketRefundKey(refundId),
          });
        }
      }
    } else if (target === RefundStatus.FAILED) {
      const moved = await tx.refund.updateMany({
        where: { id: refundId, status: { not: RefundStatus.FAILED } },
        data: { status: RefundStatus.FAILED, stripeRefundId },
      });
      if (moved.count === 1) {
        await tx.tickets.updateMany({
          where: {
            refundId,
            status: TicketStatus.REFUNDED,
            checkinTimestamp: { not: null },
          },
          data: { status: TicketStatus.NOT_AVAILABLE },
        });
        await tx.tickets.updateMany({
          where: { refundId, status: TicketStatus.REFUNDED },
          data: { status: TicketStatus.VALID },
        });
        await tx.tickets.updateMany({
          where: { refundId },
          data: { refundId: null },
        });
      }
    } else if (stripeRefundId) {
      await tx.refund.updateMany({
        where: { id: refundId, stripeRefundId: null },
        data: { stripeRefundId },
      });
    }
    const settled = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      select: { status: true },
    });
    return settled.status;
  });
}

/**
 * The `refund.updated` webhook's entry. Refunds TropTix did not create through
 * `refundTickets` (the expiry-race refund, the Stripe dashboard) carry no
 * `refundId` and are left alone.
 */
export async function settleStripeRefund(
  prisma: PrismaClient,
  stripeRefund: Pick<Stripe.Refund, 'id' | 'status' | 'metadata'>
): Promise<RefundStatus | null> {
  const refundId = stripeRefund.metadata?.refundId;
  if (!refundId) return null;
  const known = await prisma.refund.findUnique({
    where: { id: refundId },
    select: { id: true },
  });
  if (!known) {
    console.warn(
      `[Refunds] Stripe refund ${stripeRefund.id} names unknown refund ${refundId}`
    );
    return null;
  }
  return settleRefund(prisma, refundId, stripeRefund);
}
