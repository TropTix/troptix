// Real Postgres via POSTGRES_PRISMA_URL (see reservations.test.ts) — point it
// at a preview/dev branch or the local stack, never prod.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type Stripe from 'stripe';
import prisma from '@troptix/db';
import type { Actor } from '../trpc/context';
import { generateId } from './_shared/ids';
import {
  ConflictError,
  NotFoundError,
  RefundExceedsUnpaidEarningsError,
  RefundRejectedError,
} from './_shared/errors';
import { createEvent } from './organizer-event-write';
import { unpaidEarningsCents } from './organizer-payouts';
import {
  refundTickets,
  resendLostRefunds,
  settleStripeRefund,
} from './organizer-refunds';

const RUN = generateId().slice(0, 8);
const OWNER_ID = `test-refund-owner-${RUN}`;
const STAFF_ID = `test-refund-staff-${RUN}`;
const STRANGER_ID = `test-refund-other-${RUN}`;
const OWNER: Actor = { kind: 'user', userId: OWNER_ID, role: 'PATRON' };
const STAFF: Actor = { kind: 'user', userId: STAFF_ID, role: 'PATRON' };
const STRANGER: Actor = { kind: 'user', userId: STRANGER_ID, role: 'PATRON' };

// $45.00 passed-fee tickets: fee 8% × 4500 + 50 = 410.
const PRICE = 4500;
const FEE = 410;

let eventId: string;
let organizationId: string;
let ticketTypeId: string;

function fakeStripe(
  create: (params: Stripe.RefundCreateParams) => Promise<Partial<Stripe.Refund>>
) {
  const spy = vi.fn(
    async (params: Stripe.RefundCreateParams, _opts: Stripe.RequestOptions) =>
      create(params)
  );
  return { stripe: { refunds: { create: spy } } as unknown as Stripe, spy };
}

const succeeding = () =>
  fakeStripe(async () => ({
    id: `re_${generateId()}`,
    status: 'succeeded' as const,
  }));

async function makeOrder(ticketCount = 3) {
  const orderId = generateId();
  const ticketIds = Array.from({ length: ticketCount }, () => generateId());
  await prisma.orders.create({
    data: {
      id: orderId,
      status: 'COMPLETED',
      type: 'PAID',
      stripePaymentId: `pi_${orderId}`,
      email: 'buyer@example.test',
      total: (ticketCount * (PRICE + FEE)) / 100,
      subtotal: (ticketCount * PRICE) / 100,
      fees: (ticketCount * FEE) / 100,
      totalCents: ticketCount * (PRICE + FEE),
      subtotalCents: ticketCount * PRICE,
      feesCents: ticketCount * FEE,
      event: { connect: { id: eventId } },
      tickets: {
        createMany: {
          data: ticketIds.map((id) => ({
            id,
            status: 'VALID' as const,
            ticketsType: 'PAID' as const,
            subtotal: PRICE / 100,
            fees: FEE / 100,
            total: (PRICE + FEE) / 100,
            eventId,
            ticketTypeId,
          })),
        },
      },
    },
  });
  await prisma.ticketTypes.update({
    where: { id: ticketTypeId },
    data: { sold: { increment: ticketCount } },
  });
  return { orderId, ticketIds };
}

beforeAll(async () => {
  await prisma.users.createMany({
    data: [
      { id: OWNER_ID, email: `${OWNER_ID}@example.test` },
      {
        id: STAFF_ID,
        email: `${STAFF_ID}@example.test`,
        isPlatformOwner: true,
      },
      { id: STRANGER_ID, email: `${STRANGER_ID}@example.test` },
    ],
  });
  ({ eventId } = await createEvent(prisma, OWNER, {
    name: 'Refund Test Event',
    description: 'Fixture for organizer-refunds.db.test.ts',
    startsAt: new Date('2026-12-19T20:00:00.000Z'),
    endsAt: new Date('2026-12-20T02:00:00.000Z'),
    timeZone: 'America/Jamaica',
    venue: 'Test Pier',
    address: '9 Harbour Street, Kingston',
    ticketTypes: [],
  }));
  const event = await prisma.events.findUniqueOrThrow({
    where: { id: eventId },
    select: { organizationId: true },
  });
  organizationId = event.organizationId;
  ({ id: ticketTypeId } = await prisma.ticketTypes.create({
    data: {
      name: 'General admission',
      description: 'Standard entry',
      maxPurchasePerUser: 10,
      capacity: 300,
      saleStartsAt: new Date('2026-11-01T00:00:00.000Z'),
      saleEndsAt: new Date('2026-12-19T20:00:00.000Z'),
      price: PRICE / 100,
      priceCents: PRICE,
      eventId,
    },
  }));
});

beforeEach(async () => {
  await prisma.payoutRequest.deleteMany({ where: { organizationId } });
});

afterAll(async () => {
  const refunds = await prisma.refund.findMany({
    where: { order: { eventId } },
    select: { id: true },
  });
  await prisma.email.deleteMany({
    where: { subjectId: { in: refunds.map((r) => r.id) } },
  });
  await prisma.tickets.deleteMany({ where: { eventId } });
  await prisma.refund.deleteMany({ where: { order: { eventId } } });
  await prisma.orders.deleteMany({ where: { eventId } });
  await prisma.ticketTypes.deleteMany({ where: { eventId } });
  await prisma.payoutRequest.deleteMany({ where: { organizationId } });
  await prisma.events.deleteMany({ where: { id: eventId } });
  await prisma.organization.deleteMany({ where: { ownerUserId: OWNER_ID } });
  await prisma.users.deleteMany({
    where: { id: { in: [OWNER_ID, STAFF_ID, STRANGER_ID] } },
  });
  await prisma.$disconnect();
});

describe('refundTickets (real DB)', () => {
  it('refunds one ticket, keeps the fee, and leaves it counted as sold', async () => {
    const { orderId, ticketIds } = await makeOrder();
    const soldBefore = (
      await prisma.ticketTypes.findUniqueOrThrow({
        where: { id: ticketTypeId },
      })
    ).sold;
    const unpaidBefore = await unpaidEarningsCents(
      prisma,
      organizationId,
      new Date()
    );
    const { stripe, spy } = succeeding();

    const result = await refundTickets(prisma, stripe, OWNER, {
      eventId,
      orderId,
      ticketIds: [ticketIds[0]],
      refundFee: false,
      reason: 'Cannot make it',
    });

    expect(result).toMatchObject({ status: 'SUCCEEDED', amountCents: PRICE });
    expect(spy).toHaveBeenCalledWith(
      {
        payment_intent: `pi_${orderId}`,
        amount: PRICE,
        metadata: { refundId: result.refundId, orderId },
      },
      { idempotencyKey: `ticket-refund-${result.refundId}` }
    );

    const refund = await prisma.refund.findUniqueOrThrow({
      where: { id: result.refundId },
      include: { tickets: { select: { id: true, status: true } } },
    });
    expect(refund).toMatchObject({
      status: 'SUCCEEDED',
      amountCents: PRICE,
      feeRefunded: false,
      reason: 'Cannot make it',
      issuedByUserId: OWNER_ID,
    });
    expect(refund.stripeRefundId).toMatch(/^re_/);
    expect(refund.tickets).toEqual([{ id: ticketIds[0], status: 'REFUNDED' }]);

    const untouched = await prisma.tickets.findMany({
      where: { id: { in: ticketIds.slice(1) } },
      select: { status: true, refundId: true },
    });
    expect(untouched).toEqual([
      { status: 'VALID', refundId: null },
      { status: 'VALID', refundId: null },
    ]);

    const soldAfter = (
      await prisma.ticketTypes.findUniqueOrThrow({
        where: { id: ticketTypeId },
      })
    ).sold;
    expect(soldAfter).toBe(soldBefore);

    expect(await unpaidEarningsCents(prisma, organizationId, new Date())).toBe(
      unpaidBefore - PRICE
    );

    const email = await prisma.email.findUniqueOrThrow({
      where: { idempotencyKey: `ticket-refund-${result.refundId}` },
    });
    expect(email).toMatchObject({
      type: 'ticket_refund',
      subjectId: result.refundId,
      to: 'buyer@example.test',
    });
  });

  it('adds the passed fee when the fee is refunded', async () => {
    const { orderId, ticketIds } = await makeOrder(2);
    const result = await refundTickets(prisma, succeeding().stripe, OWNER, {
      eventId,
      orderId,
      ticketIds,
      refundFee: true,
    });
    expect(result.amountCents).toBe(2 * (PRICE + FEE));
  });

  it('refuses a ticket that was already refunded', async () => {
    const { orderId, ticketIds } = await makeOrder(1);
    const input = { eventId, orderId, ticketIds, refundFee: false };
    await refundTickets(prisma, succeeding().stripe, OWNER, input);

    const { stripe, spy } = succeeding();
    await expect(refundTickets(prisma, stripe, OWNER, input)).rejects.toThrow(
      ConflictError
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses a ticket from another order', async () => {
    const first = await makeOrder(1);
    const second = await makeOrder(1);
    await expect(
      refundTickets(prisma, succeeding().stripe, OWNER, {
        eventId,
        orderId: first.orderId,
        ticketIds: second.ticketIds,
        refundFee: false,
      })
    ).rejects.toThrow(NotFoundError);
  });

  it('hides another Organization’s order', async () => {
    const { orderId, ticketIds } = await makeOrder(1);
    await expect(
      refundTickets(prisma, succeeding().stripe, STRANGER, {
        eventId,
        orderId,
        ticketIds,
        refundFee: false,
      })
    ).rejects.toThrow(NotFoundError);
  });

  it('stops an Organizer past their unpaid earnings, but not a Platform Owner', async () => {
    const { orderId, ticketIds } = await makeOrder(1);
    const unpaid = await unpaidEarningsCents(
      prisma,
      organizationId,
      new Date()
    );
    // Pay out all but $10.00, so a $45.00 refund no longer fits.
    await prisma.payoutRequest.create({
      data: {
        organizationId,
        requestedByUserId: OWNER_ID,
        amountCents: unpaid - 1000,
        status: 'PAID',
        resolvedAt: new Date(),
        resolvedByUserId: STAFF_ID,
        rail: 'MERCURY',
        reference: `TEST-${RUN}`,
      },
    });
    const input = { eventId, orderId, ticketIds, refundFee: false };

    const blocked = succeeding();
    await expect(
      refundTickets(prisma, blocked.stripe, OWNER, input)
    ).rejects.toThrow(RefundExceedsUnpaidEarningsError);
    expect(blocked.spy).not.toHaveBeenCalled();
    expect(await prisma.refund.count({ where: { orderId } })).toBe(0);

    const result = await refundTickets(prisma, succeeding().stripe, STAFF, {
      ...input,
      viewAsOrganizerUserId: OWNER_ID,
    });
    expect(result.status).toBe('SUCCEEDED');
    const refund = await prisma.refund.findUniqueOrThrow({
      where: { id: result.refundId },
    });
    expect(refund.issuedByUserId).toBe(STAFF_ID);
    expect(await unpaidEarningsCents(prisma, organizationId, new Date())).toBe(
      1000 - PRICE
    );
  });

  it('releases the tickets when Stripe rejects the refund', async () => {
    const { orderId, ticketIds } = await makeOrder(1);
    const { stripe } = fakeStripe(async () => {
      throw Object.assign(new Error('Charge ch_1 has been disputed.'), {
        type: 'StripeInvalidRequestError',
      });
    });

    await expect(
      refundTickets(prisma, stripe, OWNER, {
        eventId,
        orderId,
        ticketIds,
        refundFee: false,
      })
    ).rejects.toThrow(RefundRejectedError);

    const refund = await prisma.refund.findFirstOrThrow({ where: { orderId } });
    expect(refund.status).toBe('FAILED');
    const ticket = await prisma.tickets.findUniqueOrThrow({
      where: { id: ticketIds[0] },
    });
    expect(ticket).toMatchObject({ status: 'VALID', refundId: null });
  });

  it('leaves a refund PENDING with its tickets claimed when Stripe’s answer is lost', async () => {
    const { orderId, ticketIds } = await makeOrder(1);
    const { stripe } = fakeStripe(async () => {
      throw Object.assign(new Error('socket hang up'), {
        type: 'StripeConnectionError',
      });
    });

    await expect(
      refundTickets(prisma, stripe, OWNER, {
        eventId,
        orderId,
        ticketIds,
        refundFee: false,
      })
    ).rejects.toThrow('socket hang up');

    const refund = await prisma.refund.findFirstOrThrow({ where: { orderId } });
    expect(refund.status).toBe('PENDING');
    const ticket = await prisma.tickets.findUniqueOrThrow({
      where: { id: ticketIds[0] },
    });
    expect(ticket.refundId).toBe(refund.id);
  });

  it('refuses a ticket whose own refund would be $0', async () => {
    const { orderId, ticketIds } = await makeOrder(2);
    await prisma.tickets.update({
      where: { id: ticketIds[1] },
      data: { subtotal: null },
    });
    const { stripe, spy } = succeeding();

    await expect(
      refundTickets(prisma, stripe, OWNER, {
        eventId,
        orderId,
        ticketIds,
        refundFee: false,
      })
    ).rejects.toThrow(ConflictError);
    expect(spy).not.toHaveBeenCalled();
  });

  it('lets only one of two racing refunds claim the same ticket', async () => {
    const { orderId, ticketIds } = await makeOrder(1);
    const input = { eventId, orderId, ticketIds, refundFee: false };
    const { stripe, spy } = fakeStripe(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { id: `re_${generateId()}`, status: 'succeeded' as const };
    });

    const results = await Promise.allSettled([
      refundTickets(prisma, stripe, OWNER, input),
      refundTickets(prisma, stripe, OWNER, input),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect((rejected as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictError
    );
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('settleStripeRefund (real DB)', () => {
  async function pendingRefund() {
    const { orderId, ticketIds } = await makeOrder(1);
    const { stripe } = fakeStripe(async () => ({
      id: `re_${generateId()}`,
      status: 'pending' as const,
    }));
    const { refundId } = await refundTickets(prisma, stripe, OWNER, {
      eventId,
      orderId,
      ticketIds,
      refundFee: false,
    });
    const { stripeRefundId } = await prisma.refund.findUniqueOrThrow({
      where: { id: refundId },
    });
    return {
      refundId,
      stripeRefundId: stripeRefundId!,
      ticketId: ticketIds[0],
    };
  }

  const event = (
    id: string,
    refundId: string,
    status: Stripe.Refund['status']
  ) => ({
    id,
    status,
    metadata: { refundId },
  });

  const ticketOf = (id: string) =>
    prisma.tickets.findUniqueOrThrow({ where: { id } });

  it('finishes a pending refund when Stripe reports it succeeded', async () => {
    const { refundId, stripeRefundId, ticketId } = await pendingRefund();
    expect(await ticketOf(ticketId)).toMatchObject({
      status: 'VALID',
      refundId,
    });

    await settleStripeRefund(
      prisma,
      event(stripeRefundId, refundId, 'succeeded')
    );
    await settleStripeRefund(
      prisma,
      event(stripeRefundId, refundId, 'succeeded')
    );

    expect(
      await prisma.refund.findUniqueOrThrow({ where: { id: refundId } })
    ).toMatchObject({ status: 'SUCCEEDED' });
    expect(await ticketOf(ticketId)).toMatchObject({
      status: 'REFUNDED',
      refundId,
    });
    expect(await prisma.email.count({ where: { subjectId: refundId } })).toBe(
      1
    );
  });

  it('gives a refunded ticket back, still checked in, when the refund later fails', async () => {
    const { refundId, stripeRefundId, ticketId } = await pendingRefund();
    await prisma.tickets.update({
      where: { id: ticketId },
      data: { status: 'NOT_AVAILABLE', checkinTimestamp: new Date() },
    });
    await settleStripeRefund(
      prisma,
      event(stripeRefundId, refundId, 'succeeded')
    );
    const before = await unpaidEarningsCents(
      prisma,
      organizationId,
      new Date()
    );

    await settleStripeRefund(prisma, event(stripeRefundId, refundId, 'failed'));

    expect(
      await prisma.refund.findUniqueOrThrow({ where: { id: refundId } })
    ).toMatchObject({ status: 'FAILED' });
    expect(await ticketOf(ticketId)).toMatchObject({
      status: 'NOT_AVAILABLE',
      refundId: null,
    });
    expect(await unpaidEarningsCents(prisma, organizationId, new Date())).toBe(
      before + PRICE
    );
    expect(
      await prisma.email.count({
        where: { idempotencyKey: `ticket-refund-${refundId}` },
      })
    ).toBe(0);
  });

  it('keeps a failed refund failed when a stale success arrives after it', async () => {
    const { refundId, stripeRefundId, ticketId } = await pendingRefund();

    await settleStripeRefund(prisma, event(stripeRefundId, refundId, 'failed'));
    await settleStripeRefund(
      prisma,
      event(stripeRefundId, refundId, 'succeeded')
    );

    expect(
      await prisma.refund.findUniqueOrThrow({ where: { id: refundId } })
    ).toMatchObject({ status: 'FAILED' });
    expect(await ticketOf(ticketId)).toMatchObject({
      status: 'VALID',
      refundId: null,
    });
  });

  it('ignores refunds TropTix did not create', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      await settleStripeRefund(prisma, {
        id: 're_x',
        status: 'succeeded',
        metadata: {},
      })
    ).toBeNull();
    expect(
      await settleStripeRefund(
        prisma,
        event('re_y', 'no-such-refund', 'succeeded')
      )
    ).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('resendLostRefunds (real DB)', () => {
  const refundIdOf = (params: Stripe.RefundCreateParams) =>
    (params.metadata || {}).refundId;

  const lostAnswer = () =>
    fakeStripe(async () => {
      throw Object.assign(new Error('socket hang up'), {
        type: 'StripeConnectionError',
      });
    });

  async function lostRefund(minutesAgo: number) {
    const { orderId, ticketIds } = await makeOrder(1);
    const { stripe } = lostAnswer();
    await expect(
      refundTickets(prisma, stripe, OWNER, {
        eventId,
        orderId,
        ticketIds,
        refundFee: false,
      })
    ).rejects.toThrow('socket hang up');
    const refund = await prisma.refund.findFirstOrThrow({ where: { orderId } });
    await prisma.refund.update({
      where: { id: refund.id },
      data: { createdAt: new Date(Date.now() - minutesAgo * 60_000) },
    });
    return { refundId: refund.id, ticketId: ticketIds[0] };
  }

  it('resends an unanswered refund with the same key and settles it', async () => {
    const { refundId, ticketId } = await lostRefund(10);
    const fresh = await lostRefund(1);
    const { stripe, spy } = succeeding();

    await resendLostRefunds(prisma, stripe);

    const calls = spy.mock.calls.filter(
      ([params]) => refundIdOf(params) === refundId
    );
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toMatchObject({ amount: PRICE });
    expect(calls[0][1]).toEqual({
      idempotencyKey: `ticket-refund-${refundId}`,
    });
    expect(
      await prisma.refund.findUniqueOrThrow({ where: { id: refundId } })
    ).toMatchObject({ status: 'SUCCEEDED' });
    expect(
      await prisma.tickets.findUniqueOrThrow({ where: { id: ticketId } })
    ).toMatchObject({ status: 'REFUNDED' });
    expect(spy.mock.calls.some(([p]) => refundIdOf(p) === fresh.refundId)).toBe(
      false
    );
  });

  it('leaves a refund older than Stripe’s idempotency window for a person', async () => {
    const { refundId } = await lostRefund(24 * 60);
    const { stripe, spy } = succeeding();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { tooOld } = await resendLostRefunds(prisma, stripe);

    expect(tooOld).toBeGreaterThanOrEqual(1);
    expect(spy.mock.calls.some(([p]) => refundIdOf(p) === refundId)).toBe(
      false
    );
    error.mockRestore();
    await prisma.refund.update({
      where: { id: refundId },
      data: { status: 'FAILED' },
    });
  });
});
