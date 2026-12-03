import type Stripe from 'stripe';
import {
  EmailStatus,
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

// What the buyer gets back, and exactly what comes off the Organizer's earnings.
// A priced ticket stored with fees = 0 absorbed its fee, as the ledger derives it.
export function ticketRefundCents(
  ticket: { subtotalCents: number; feesCents: number },
  refundFee: boolean
): number {
  if (ticket.subtotalCents <= 0) return 0;
  const absorbed = ticket.feesCents === 0;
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

// Claim the tickets under the ledger lock before calling Stripe. A lost answer
// leaves the Refund PENDING for the webhook or `resendLostRefunds` to settle.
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

  const amounts = order.tickets.map((t) =>
    ticketRefundCents(
      { subtotalCents: toCents(t.subtotal), feesCents: toCents(t.fees) },
      input.refundFee
    )
  );
  if (amounts.some((cents) => cents <= 0)) {
    throw new ConflictError(
      input.refundFee
        ? 'A ticket in this refund has nothing to refund'
        : 'A ticket in this refund only has money to return if the service fee is refunded too'
    );
  }
  const amountCents = amounts.reduce((sum, cents) => sum + cents, 0);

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

  const { status, failureReason } = await sendStripeRefund(prisma, stripe, {
    id: refund.id,
    amountCents,
    orderId: order.id,
    paymentIntentId: order.stripePaymentId,
  });
  if (status === RefundStatus.FAILED) {
    throw new RefundRejectedError(
      failureReason ?? 'Stripe could not refund this payment'
    );
  }

  logPlatformOwnerWrite(actor, scope, 'refund_tickets', {
    eventId: input.eventId,
    orderId: order.id,
    refundId: refund.id,
  });

  return { refundId: refund.id, status, amountCents };
}

// The same parameters and key every time, so a resend gets Stripe's stored answer.
async function sendStripeRefund(
  prisma: PrismaClient,
  stripe: Stripe,
  refund: {
    id: string;
    amountCents: number;
    orderId: string;
    paymentIntentId: string;
  }
): Promise<{ status: RefundStatus; failureReason: string | null }> {
  let stripeRefund: Stripe.Refund;
  try {
    stripeRefund = await stripe.refunds.create(
      {
        payment_intent: refund.paymentIntentId,
        amount: refund.amountCents,
        metadata: { refundId: refund.id, orderId: refund.orderId },
      },
      { idempotencyKey: ticketRefundKey(refund.id) }
    );
  } catch (err) {
    if (!isStripeRejection(err)) throw err;
    await settleRefund(prisma, refund.id, { id: null, status: 'failed' });
    return {
      status: RefundStatus.FAILED,
      failureReason: (err as Error).message,
    };
  }
  const status = await settleRefund(prisma, refund.id, stripeRefund);
  return { status, failureReason: stripeRefund.failure_reason ?? null };
}

const RESEND_AFTER_MS = 5 * 60 * 1000;
// Stripe keeps idempotency keys for 24 hours; a resend after that could refund twice.
const RESEND_WINDOW_MS = 23 * 60 * 60 * 1000;
const RESEND_BATCH = 50;

/** Resends refunds Stripe never answered, whether the request or the answer was lost. */
export async function resendLostRefunds(
  prisma: PrismaClient,
  stripe: Stripe,
  now: Date = new Date()
): Promise<{ resent: number; tooOld: number }> {
  const windowStart = new Date(now.getTime() - RESEND_WINDOW_MS);
  const lost = await prisma.refund.findMany({
    where: {
      status: RefundStatus.PENDING,
      stripeRefundId: null,
      createdAt: {
        gte: windowStart,
        lt: new Date(now.getTime() - RESEND_AFTER_MS),
      },
    },
    select: {
      id: true,
      amountCents: true,
      order: { select: { id: true, stripePaymentId: true } },
    },
    orderBy: { createdAt: 'asc' },
    take: RESEND_BATCH,
  });

  let resent = 0;
  for (const refund of lost) {
    if (!refund.order.stripePaymentId) continue;
    try {
      await sendStripeRefund(prisma, stripe, {
        id: refund.id,
        amountCents: refund.amountCents,
        orderId: refund.order.id,
        paymentIntentId: refund.order.stripePaymentId,
      });
      resent++;
    } catch (err) {
      console.error(`[Refunds] Resending refund ${refund.id} failed:`, err);
    }
  }

  const tooOld = await prisma.refund.count({
    where: {
      status: RefundStatus.PENDING,
      stripeRefundId: null,
      createdAt: { lt: windowStart },
    },
  });
  if (tooOld > 0) {
    console.error(
      `[Refunds] ${tooOld} refunds went unanswered for over 23 hours; check them in Stripe by hand`
    );
  }
  return { resent, tooOld };
}

// Conditional updates, so the call and the webhook can answer in either order
// and FAILED is final. A failed refund gives its tickets back.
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
        await tx.email.deleteMany({
          where: {
            idempotencyKey: ticketRefundKey(refundId),
            status: EmailStatus.PENDING,
          },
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

// Refunds made elsewhere (the expiry-race refund, the dashboard) have no refundId.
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
