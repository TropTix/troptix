import { OrderStatus, OrderType, TicketStatus } from '@troptix/db';
import type { PrismaClient } from '@troptix/db';
import type { Actor } from '../trpc/context';
import type {
  EventOrderRow,
  OrderDetail,
  OrderRefundState,
  OrderTicket,
  ViewAsInput,
} from '../contracts/organizer';
import { NotFoundError } from './_shared/errors';
import { customerDisplay, toCents } from './_shared/organizerMapping';
import { unpaidEarningsCents } from './organizer-payouts';
import {
  REFUNDABLE_TICKET_STATUSES,
  ticketRefundCents,
} from './organizer-refunds';
import { eventsInScope, resolveOrganizerScope } from './organizer-scope';

/** Newest-N cap on the list read. The full set is the CSV export's job. */
export const ORDERS_LIST_LIMIT = 200;

export async function listEventOrders(
  prisma: PrismaClient,
  actor: Actor,
  eventId: string,
  input: ViewAsInput = {}
): Promise<EventOrderRow[]> {
  const scope = await resolveOrganizerScope(
    prisma,
    actor,
    input.viewAsOrganizerUserId
  );

  // A non-owned or missing event yields a null gate → NotFound (not a
  // misleading empty list).
  const ownedEvent = eventsInScope(scope);
  const [event, rows] = await Promise.all([
    prisma.events.findFirst({
      where: { id: eventId, ...ownedEvent },
      select: { id: true },
    }),
    prisma.orders.findMany({
      // PENDING is an in-flight/abandoned checkout, not an order to manage —
      // the list is the terminal states (completed, cancelled).
      where: { eventId, event: ownedEvent, status: { not: 'PENDING' } },
      select: {
        id: true,
        name: true,
        email: true,
        total: true,
        status: true,
        createdAt: true,
        _count: { select: { tickets: true } },
      },
      orderBy: { createdAt: { sort: 'desc', nulls: 'last' } },
      take: ORDERS_LIST_LIMIT,
    }),
  ]);

  if (!event) {
    throw new NotFoundError('Event not found');
  }

  const refundedGroups = rows.length
    ? await prisma.tickets.groupBy({
        by: ['orderId'],
        where: {
          orderId: { in: rows.map((order) => order.id) },
          status: TicketStatus.REFUNDED,
        },
        _count: { _all: true },
      })
    : [];
  const refundedByOrder = new Map(
    refundedGroups.map((group) => [group.orderId, group._count._all])
  );

  return rows.map((order) => {
    const refunded = refundedByOrder.get(order.id) ?? 0;
    return {
      id: order.id,
      customerDisplay: customerDisplay(order),
      amountChargedCents: toCents(order.total),
      ticketCount: order._count.tickets,
      createdAt: order.createdAt?.toISOString() ?? null,
      status: order.status,
      refundedTicketCount: refunded,
      refundState: refundStateOf(refunded, order._count.tickets),
    };
  });
}

function refundStateOf(refunded: number, total: number): OrderRefundState {
  if (refunded === 0) return 'none';
  return refunded === total ? 'full' : 'partial';
}

export async function getOrderDetail(
  prisma: PrismaClient,
  actor: Actor,
  eventId: string,
  orderId: string,
  input: ViewAsInput = {},
  now: Date = new Date()
): Promise<OrderDetail> {
  const scope = await resolveOrganizerScope(
    prisma,
    actor,
    input.viewAsOrganizerUserId
  );

  const order = await prisma.orders.findFirst({
    // Scoped by event ownership AND the eventId in the URL — an order can't be
    // read through a sibling event, even one the actor also owns.
    where: {
      id: orderId,
      eventId,
      event: eventsInScope(scope),
    },
    select: {
      id: true,
      status: true,
      createdAt: true,
      name: true,
      firstName: true,
      lastName: true,
      email: true,
      telephoneNumber: true,
      cardType: true,
      cardLast4: true,
      subtotal: true,
      fees: true,
      total: true,
      subtotalCents: true,
      feesCents: true,
      totalCents: true,
      type: true,
      stripePaymentId: true,
      event: { select: { organizationId: true } },
      tickets: {
        select: {
          id: true,
          status: true,
          refundId: true,
          subtotal: true,
          fees: true,
          ticketType: { select: { name: true, price: true } },
        },
        orderBy: { createdAt: 'asc' },
      },
      refunds: {
        select: {
          id: true,
          createdAt: true,
          amountCents: true,
          feeRefunded: true,
          status: true,
          reason: true,
          issuedBy: {
            select: {
              name: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
          tickets: { select: { ticketType: { select: { name: true } } } },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });

  if (!order) {
    throw new NotFoundError('Order not found');
  }

  const paid =
    order.status === OrderStatus.COMPLETED &&
    order.type === OrderType.PAID &&
    Boolean(order.stripePaymentId);
  const tickets = order.tickets.map((ticket) => toOrderTicket(ticket, paid));
  const refundedCount = tickets.filter((t) => t.state === 'refunded').length;
  const refundLimitCents = tickets.some((t) => t.refundable)
    ? await unpaidEarningsCents(prisma, order.event.organizationId, now)
    : null;

  return {
    id: order.id,
    status: order.status,
    createdAt: order.createdAt?.toISOString() ?? null,
    customer: {
      name: fullName(order),
      email: order.email,
      phone: order.telephoneNumber,
    },
    tickets,
    // Prefer the reservation-era cents columns; fall back to the legacy floats
    // for orders written before that cutover.
    subtotalCents: order.subtotalCents ?? toCents(order.subtotal),
    feesCents: order.feesCents ?? toCents(order.fees),
    totalCents: order.totalCents ?? toCents(order.total),
    paymentMethod:
      order.cardType && order.cardLast4
        ? `${order.cardType} ····${order.cardLast4}`
        : null,
    refunds: order.refunds.map((refund) => ({
      id: refund.id,
      createdAt: refund.createdAt.toISOString(),
      amountCents: refund.amountCents,
      feeRefunded: refund.feeRefunded,
      status: refund.status,
      reason: refund.reason,
      issuedBy: fullName(refund.issuedBy) ?? refund.issuedBy.email,
      tickets: countByName(
        refund.tickets.map((t) => t.ticketType?.name ?? 'Ticket')
      ),
    })),
    refundedCents: order.refunds
      .filter((refund) => refund.status !== 'FAILED')
      .reduce((sum, refund) => sum + refund.amountCents, 0),
    refundState: refundStateOf(refundedCount, tickets.length),
    refundLimitCents,
  };
}

const CHECKED_IN: TicketStatus[] = [
  TicketStatus.NOT_AVAILABLE,
  TicketStatus.USED,
];

function toOrderTicket(
  ticket: {
    id: string;
    status: TicketStatus;
    refundId: string | null;
    subtotal: number | null;
    fees: number | null;
    ticketType: { name: string; price: number } | null;
  },
  paidOrder: boolean
): OrderTicket {
  const priceCents = toCents(ticket.subtotal ?? ticket.ticketType?.price ?? 0);
  const state: OrderTicket['state'] =
    ticket.status === TicketStatus.REFUNDED
      ? 'refunded'
      : ticket.status === TicketStatus.CANCELLED
        ? 'cancelled'
        : CHECKED_IN.includes(ticket.status)
          ? 'checked_in'
          : 'valid';
  const feeCents = toCents(ticket.fees);
  const stored = {
    subtotalCents: toCents(ticket.subtotal),
    feesCents: feeCents,
  };
  return {
    id: ticket.id,
    name: ticket.ticketType?.name ?? 'Ticket',
    priceCents,
    feeCents,
    state,
    refundable:
      paidOrder &&
      priceCents > 0 &&
      ticket.refundId === null &&
      REFUNDABLE_TICKET_STATUSES.includes(ticket.status),
    refundCents: {
      feeKept: ticketRefundCents(stored, false),
      feeReturned: ticketRefundCents(stored, true),
    },
  };
}

function countByName(names: string[]): { name: string; quantity: number }[] {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return Array.from(counts, ([name, quantity]) => ({ name, quantity }));
}

function fullName(order: {
  name: string | null;
  firstName: string | null;
  lastName: string | null;
}): string | null {
  if (order.name?.trim()) return order.name.trim();
  const joined = [order.firstName, order.lastName]
    .filter((part) => part?.trim())
    .join(' ');
  return joined || null;
}
