import { ownedOrganizations } from './_shared/owned-organizations.fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@troptix/db';
import type { Actor } from '../trpc/context';
import { getOrderDetail, listEventOrders } from './organizer-orders';
import { NotFoundError, UnauthorizedError } from './_shared/errors';

const OWNER: Actor = { kind: 'user', userId: 'owner-1', role: 'PATRON' };
const ADMIN: Actor = { kind: 'user', userId: 'admin-1', role: 'PATRON' };

function fakePrisma(
  opts: {
    platformOwner?: boolean;
    event?: unknown;
    orders?: unknown[];
    order?: unknown;
    refundedGroups?: unknown[];
    earnedRows?: unknown[];
  } = {}
) {
  const eventsFindFirst = vi
    .fn()
    .mockResolvedValue(opts.event === undefined ? { id: 'e1' } : opts.event);
  const ordersFindMany = vi.fn().mockResolvedValue(opts.orders ?? []);
  const ordersFindFirst = vi.fn().mockResolvedValue(opts.order ?? null);

  const ticketsGroupBy = vi.fn().mockResolvedValue(opts.refundedGroups ?? []);
  const prisma = {
    organization: {
      ...ownedOrganizations(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        id: 'org-1',
        payoutReleaseAtSale: false,
        payoutHoldbackPercent: null,
        payoutHoldbackDays: null,
      }),
    },
    tickets: { groupBy: ticketsGroupBy },
    payoutRequest: { groupBy: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) =>
      strings.join('').includes('SUM(COALESCE') ? (opts.earnedRows ?? []) : []
    ),
    users: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ isPlatformOwner: opts.platformOwner ?? false }),
    },
    events: { findFirst: eventsFindFirst },
    orders: { findMany: ordersFindMany, findFirst: ordersFindFirst },
  } as unknown as PrismaClient;

  return {
    prisma,
    eventsFindFirst,
    ordersFindMany,
    ordersFindFirst,
    ticketsGroupBy,
  };
}

describe('listEventOrders', () => {
  it('rejects an anonymous actor', async () => {
    const { prisma } = fakePrisma();
    await expect(
      listEventOrders(prisma, { kind: 'anonymous' }, 'e1')
    ).rejects.toThrow(UnauthorizedError);
  });

  it('scopes to the event, excludes PENDING, and caps the read', async () => {
    const { prisma, ordersFindMany } = fakePrisma();
    await listEventOrders(prisma, OWNER, 'e1');
    const args = ordersFindMany.mock.calls[0][0];
    expect(args.where).toMatchObject({
      eventId: 'e1',
      event: { organizationId: 'org-1', deletedAt: null },
      status: { not: 'PENDING' },
    });
    expect(args.take).toBe(200);
  });

  it('throws NotFound for an event the organizer doesn’t own', async () => {
    const { prisma } = fakePrisma({ event: null });
    await expect(listEventOrders(prisma, OWNER, 'e1')).rejects.toThrow(
      NotFoundError
    );
  });

  it('honors View-as for a platform owner', async () => {
    const { prisma } = fakePrisma({
      platformOwner: true,
    });
    await listEventOrders(prisma, ADMIN, 'e1', {
      viewAsOrganizerUserId: 'target',
    });
    expect(prisma.organization.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ownerUserId: 'target' } })
    );
  });

  it('shapes rows as amount charged + ticket count', async () => {
    const { prisma } = fakePrisma({
      orders: [
        {
          id: 'o1',
          name: null,
          email: 'buyer@x.com',
          total: 42,
          status: 'COMPLETED',
          createdAt: new Date('2026-07-14T10:00:00Z'),
          _count: { tickets: 3 },
        },
      ],
    });
    const rows = await listEventOrders(prisma, OWNER, 'e1');
    expect(rows[0]).toEqual({
      id: 'o1',
      customerDisplay: 'buyer@x.com',
      amountChargedCents: 4200,
      ticketCount: 3,
      createdAt: '2026-07-14T10:00:00.000Z',
      status: 'COMPLETED',
      refundedTicketCount: 0,
      refundState: 'none',
    });
  });

  it('marks orders partly or fully refunded from their refunded tickets', async () => {
    const row = (id: string, tickets: number) => ({
      id,
      name: null,
      email: 'buyer@x.com',
      total: 42,
      status: 'COMPLETED',
      createdAt: null,
      _count: { tickets },
    });
    const { prisma, ticketsGroupBy } = fakePrisma({
      orders: [row('o1', 3), row('o2', 2), row('o3', 1)],
      refundedGroups: [
        { orderId: 'o1', _count: { _all: 1 } },
        { orderId: 'o2', _count: { _all: 2 } },
      ],
    });
    const rows = await listEventOrders(prisma, OWNER, 'e1');
    expect(rows.map((r) => [r.refundedTicketCount, r.refundState])).toEqual([
      [1, 'partial'],
      [2, 'full'],
      [0, 'none'],
    ]);
    expect(ticketsGroupBy.mock.calls[0][0].where).toEqual({
      orderId: { in: ['o1', 'o2', 'o3'] },
      status: 'REFUNDED',
    });
  });
});

describe('getOrderDetail', () => {
  const order = (over: Record<string, unknown> = {}) => ({
    id: 'o1',
    status: 'COMPLETED',
    createdAt: new Date('2026-07-14T10:00:00Z'),
    name: null,
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@x.com',
    telephoneNumber: '555-0100',
    cardType: 'Visa',
    cardLast4: '4242',
    subtotal: 40,
    fees: 2.5,
    total: 42.5,
    subtotalCents: 4000,
    feesCents: 250,
    totalCents: 4250,
    type: 'PAID',
    stripePaymentId: 'pi_1',
    event: { organizationId: 'org-1' },
    tickets: [
      ticket('t1', { subtotal: 20, fees: 2.1 }),
      ticket('t2', { subtotal: 20, fees: 2.1, status: 'NOT_AVAILABLE' }),
      ticket('t3', {
        subtotal: 50,
        fees: 4.5,
        status: 'REFUNDED',
        refundId: 'r1',
        ticketType: { name: 'VIP', price: 50 },
      }),
    ],
    refunds: [],
    ...over,
  });
  const ticket = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    status: 'VALID',
    refundId: null,
    subtotal: 20,
    fees: 2.1,
    ticketType: { name: 'GA', price: 20 },
    ...over,
  });

  it('throws NotFound when the order isn’t under the owned event', async () => {
    const { prisma, ordersFindFirst } = fakePrisma({ order: null });
    await expect(getOrderDetail(prisma, OWNER, 'e1', 'o1')).rejects.toThrow(
      NotFoundError
    );
    // Scoped by BOTH the URL's eventId and event ownership — an order must not
    // be readable through a sibling event.
    expect(ordersFindFirst.mock.calls[0][0].where).toMatchObject({
      id: 'o1',
      eventId: 'e1',
      event: { organizationId: 'org-1', deletedAt: null },
    });
  });

  it('lists each ticket with its state and whether it can be refunded', async () => {
    const { prisma } = fakePrisma({ order: order() });
    const detail = await getOrderDetail(prisma, OWNER, 'e1', 'o1');
    expect(detail.tickets).toEqual([
      {
        id: 't1',
        name: 'GA',
        priceCents: 2000,
        feeCents: 210,
        state: 'valid',
        refundable: true,
        refundCents: { feeKept: 2000, feeReturned: 2210 },
      },
      {
        id: 't2',
        name: 'GA',
        priceCents: 2000,
        feeCents: 210,
        state: 'checked_in',
        refundable: true,
        refundCents: { feeKept: 2000, feeReturned: 2210 },
      },
      {
        id: 't3',
        name: 'VIP',
        priceCents: 5000,
        feeCents: 450,
        state: 'refunded',
        refundable: false,
        refundCents: { feeKept: 5000, feeReturned: 5450 },
      },
    ]);
    expect(detail.refundState).toBe('partial');
  });

  it('prices tickets from what was paid, not the current ticket type price', async () => {
    const { prisma } = fakePrisma({
      order: order({ tickets: [ticket('t1', { subtotal: 15 })] }),
    });
    const detail = await getOrderDetail(prisma, OWNER, 'e1', 'o1');
    expect(detail.tickets[0].priceCents).toBe(1500);
  });

  it('labels a deleted ticket type’s ticket and prices it at what was paid', async () => {
    const { prisma } = fakePrisma({
      order: order({
        tickets: [ticket('t1', { subtotal: 25, ticketType: null })],
      }),
    });
    const detail = await getOrderDetail(prisma, OWNER, 'e1', 'o1');
    expect(detail.tickets[0]).toMatchObject({
      name: 'Ticket',
      priceCents: 2500,
    });
  });

  it('falls back to the ticket type price for a legacy ticket with no subtotal', async () => {
    const { prisma } = fakePrisma({
      order: order({ tickets: [ticket('t1', { subtotal: null })] }),
    });
    const detail = await getOrderDetail(prisma, OWNER, 'e1', 'o1');
    expect(detail.tickets[0].priceCents).toBe(2000);
    expect(detail.tickets[0].refundable).toBe(false);
  });

  it('caps a refund at the Organization’s unpaid earnings', async () => {
    const { prisma } = fakePrisma({
      order: order(),
      earnedRows: [
        {
          eventId: 'e1',
          endsAt: new Date('2026-07-20T00:00:00Z'),
          subtotalCents: 12345n,
        },
      ],
    });
    const detail = await getOrderDetail(prisma, OWNER, 'e1', 'o1');
    expect(detail.refundLimitCents).toBe(12345);
  });

  it('offers no refund on a free order or one already fully refunded', async () => {
    const free = await getOrderDetail(
      fakePrisma({ order: order({ type: 'FREE', stripePaymentId: null }) })
        .prisma,
      OWNER,
      'e1',
      'o1'
    );
    expect(free.tickets.every((t) => !t.refundable)).toBe(true);
    expect(free.refundLimitCents).toBeNull();

    const refunded = await getOrderDetail(
      fakePrisma({
        order: order({
          tickets: [ticket('t1', { status: 'REFUNDED', refundId: 'r1' })],
        }),
      }).prisma,
      OWNER,
      'e1',
      'o1'
    );
    expect(refunded.refundState).toBe('full');
    expect(refunded.refundLimitCents).toBeNull();
  });

  it('lists refunds newest first with who issued them and what they covered', async () => {
    const { prisma } = fakePrisma({
      order: order({
        refunds: [
          {
            id: 'r2',
            createdAt: new Date('2026-07-16T10:00:00Z'),
            amountCents: 4000,
            feeRefunded: false,
            status: 'FAILED',
            reason: null,
            issuedBy: {
              name: null,
              firstName: null,
              lastName: null,
              email: 'admin@x.com',
            },
            tickets: [],
          },
          {
            id: 'r1',
            createdAt: new Date('2026-07-15T10:00:00Z'),
            amountCents: 5450,
            feeRefunded: true,
            status: 'SUCCEEDED',
            reason: 'Sick',
            issuedBy: {
              name: null,
              firstName: 'Jordan',
              lastName: 'Reid',
              email: 'jordan@x.com',
            },
            tickets: [
              { ticketType: { name: 'VIP' } },
              { ticketType: { name: 'VIP' } },
              { ticketType: null },
            ],
          },
        ],
      }),
    });
    const detail = await getOrderDetail(prisma, OWNER, 'e1', 'o1');
    expect(detail.refunds.map((r) => r.issuedBy)).toEqual([
      'admin@x.com',
      'Jordan Reid',
    ]);
    expect(detail.refunds[1].tickets).toEqual([
      { name: 'VIP', quantity: 2 },
      { name: 'Ticket', quantity: 1 },
    ]);
    expect(detail.refundedCents).toBe(5450);
  });

  it('builds the breakdown, payment method, and full name', async () => {
    // Cents columns deliberately disagree with the legacy floats (4000/250/4250)
    // to prove the cents columns win when both are present.
    const { prisma } = fakePrisma({
      order: order({ subtotalCents: 4001, feesCents: 251, totalCents: 4252 }),
    });
    const detail = await getOrderDetail(prisma, OWNER, 'e1', 'o1');
    expect(detail).toMatchObject({
      subtotalCents: 4001,
      feesCents: 251,
      totalCents: 4252,
      paymentMethod: 'Visa ····4242',
      customer: { name: 'Ada Lovelace', email: 'ada@x.com', phone: '555-0100' },
    });

    const named = await getOrderDetail(
      fakePrisma({ order: order({ name: '  Grace Hopper  ' }) }).prisma,
      OWNER,
      'e1',
      'o1'
    );
    expect(named.customer.name).toBe('Grace Hopper');
  });

  it('falls back to the legacy float columns when the cents columns are null', async () => {
    const { prisma } = fakePrisma({
      order: order({ subtotalCents: null, feesCents: null, totalCents: null }),
    });
    const detail = await getOrderDetail(prisma, OWNER, 'e1', 'o1');
    expect(detail).toMatchObject({
      subtotalCents: 4000,
      feesCents: 250,
      totalCents: 4250,
    });
  });

  it('has no payment method for a free/legacy order and labels an unknown ticket type', async () => {
    const { prisma } = fakePrisma({
      order: order({
        cardType: null,
        cardLast4: null,
        tickets: [ticket('t1', { ticketType: null, subtotal: null })],
      }),
    });
    const detail = await getOrderDetail(prisma, OWNER, 'e1', 'o1');
    expect(detail.paymentMethod).toBeNull();

    // A half-present card (legacy data) must also read as no payment method.
    const half = await getOrderDetail(
      fakePrisma({ order: order({ cardType: 'Visa', cardLast4: null }) })
        .prisma,
      OWNER,
      'e1',
      'o1'
    );
    expect(half.paymentMethod).toBeNull();
    expect(detail.tickets[0]).toMatchObject({ name: 'Ticket', priceCents: 0 });
  });
});
