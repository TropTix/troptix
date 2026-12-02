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
      email: true,
      event: { select: { organizationId: true } },
      tickets: {
        where: { id: { in: ticketIds } },
        select: {
          id: true,
          status: true,
          refundId: true,
          subtotal: true,
          fees: true,
          ticketTypeId: true,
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
    await releaseRefund(prisma, refund.id);
    throw new RefundRejectedError((err as Error).message);
  }

  const status = refundStatusOf(stripeRefund.status);
  if (status === RefundStatus.FAILED) {
    await releaseRefund(prisma, refund.id, stripeRefund.id);
    throw new RefundRejectedError(
      stripeRefund.failure_reason ?? 'Stripe could not refund this payment'
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.refund.update({
      where: { id: refund.id },
      data: { status, stripeRefundId: stripeRefund.id },
    });
    await tx.tickets.updateMany({
      where: { refundId: refund.id },
      data: { status: TicketStatus.REFUNDED },
    });
    // A refunded ticket goes back on sale.
    const perType = new Map<string, number>();
    for (const t of order.tickets) {
      if (t.ticketTypeId) {
        perType.set(t.ticketTypeId, (perType.get(t.ticketTypeId) ?? 0) + 1);
      }
    }
    for (const [ticketTypeId, count] of Array.from(perType)) {
      await tx.ticketTypes.update({
        where: { id: ticketTypeId },
        data: { sold: { decrement: count } },
      });
    }
    if (order.email) {
      await enqueueEmail(tx, {
        type: EMAIL_TYPES.ticketRefund,
        subjectId: refund.id,
        to: order.email,
        idempotencyKey: ticketRefundKey(refund.id),
      });
    }
  });

  logPlatformOwnerWrite(actor, scope, 'refund_tickets', {
    eventId: input.eventId,
    orderId: order.id,
    refundId: refund.id,
  });

  return { refundId: refund.id, status, amountCents };
}

async function releaseRefund(
  prisma: PrismaClient,
  refundId: string,
  stripeRefundId?: string
): Promise<void> {
  await prisma.$transaction([
    prisma.tickets.updateMany({
      where: { refundId },
      data: { refundId: null },
    }),
    prisma.refund.update({
      where: { id: refundId },
      data: { status: RefundStatus.FAILED, stripeRefundId },
    }),
  ]);
}
