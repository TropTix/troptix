import { ownedOrganizations } from './_shared/owned-organizations.fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@troptix/db';
import type { Actor } from '../trpc/context';
import {
  cancelPayoutRequest,
  getPayouts,
  requestPayout,
} from './organizer-payouts';
import {
  InvalidPayoutAmountError,
  NotFoundError,
  PayoutRequestPendingError,
  PayoutSetupIncompleteError,
  PayoutTermsNotAcceptedError,
  UnauthorizedError,
} from './_shared/errors';
import { PAYOUT_TERMS } from '../legal/payoutTerms';

const NOW = new Date('2026-09-01T12:00:00Z');
const OWNER: Actor = { kind: 'user', userId: 'owner-1', role: 'PATRON' };

const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

const SETUP_DONE = {
  payoutMeetingAt: new Date('2026-08-01T00:00:00Z'),
  payoutBankLinkedAt: new Date('2026-08-02T00:00:00Z'),
  payoutTermsAcceptedAt: new Date('2026-08-03T00:00:00Z'),
  payoutTermsVersion: PAYOUT_TERMS.version,
};

const DEFAULT_ORG = {
  id: 'org-1',
  payoutMeetingAt: null,
  payoutBankLinkedAt: null,
  payoutTermsAcceptedAt: null,
  payoutTermsVersion: null,
  payoutReleaseAtSale: false,
  payoutHoldbackPercent: null,
  payoutHoldbackDays: null,
};

interface FakeOpts {
  platformOwner?: boolean;
  org?: Record<string, unknown> | null;
  earnedRows?: { eventId: string; endsAt: Date; subtotalCents: bigint }[];
  absorbedGroups?: {
    eventId: string;
    subtotal: number | null;
    quantity: bigint;
  }[];
  refundedRows?: { eventId: string; amountCents: bigint }[];
  requestSums?: { status: string; _sum: { amountCents: number | null } }[];
  requests?: unknown[];
  openCount?: number;
}

function fakePrisma(opts: FakeOpts = {}) {
  const orgFindFirst = vi
    .fn()
    .mockResolvedValue(opts.org === undefined ? DEFAULT_ORG : opts.org);
  const queryRaw = vi.fn(async (strings: TemplateStringsArray) => {
    const sql = strings.join('');
    if (sql.includes('FOR UPDATE')) return [];
    if (sql.includes('FROM "Refund"')) return opts.refundedRows ?? [];
    if (sql.includes('FROM "Orders"')) return opts.earnedRows ?? [];
    return opts.absorbedGroups ?? [];
  });
  const groupBy = vi.fn().mockResolvedValue(opts.requestSums ?? []);
  const findMany = vi.fn().mockResolvedValue(opts.requests ?? []);
  const count = vi.fn().mockResolvedValue(opts.openCount ?? 0);
  const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'req-new',
    createdAt: NOW,
    status: 'REQUESTED',
    note: null,
    resolvedAt: null,
    rail: null,
    reference: null,
    adminNote: null,
    ...data,
  }));
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });

  const prisma = {
    users: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ isPlatformOwner: opts.platformOwner ?? false }),
    },
    organization: { ...ownedOrganizations(), findFirst: orgFindFirst },
    payoutRequest: { groupBy, findMany, count, create, updateMany },
    $queryRaw: queryRaw,
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(prisma)
    ),
  } as unknown as PrismaClient;

  return { prisma, orgFindFirst, queryRaw, create, count, updateMany };
}

describe('getPayouts — authorization and scoping', () => {
  it('rejects an anonymous actor', async () => {
    const { prisma } = fakePrisma();
    await expect(getPayouts(prisma, { kind: 'anonymous' })).rejects.toThrow(
      UnauthorizedError
    );
  });

  it('resolves the org by the acting owner', async () => {
    const { prisma, orgFindFirst } = fakePrisma();
    await getPayouts(prisma, OWNER, {}, NOW);
    expect(orgFindFirst.mock.calls[0][0].where).toEqual({ id: 'org-1' });
  });

  it('honors View-as for a platform owner', async () => {
    const { prisma } = fakePrisma({ platformOwner: true });
    await getPayouts(
      prisma,
      OWNER,
      { viewAsOrganizerUserId: 'target-organizer' },
      NOW
    );
    expect(prisma.organization.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ownerUserId: 'target-organizer' } })
    );
  });

  it('returns zeroed balances when the user has no organization', async () => {
    const { prisma } = fakePrisma({ org: null });
    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result).toMatchObject({
      availableCents: 0,
      pendingCents: 0,
      paidOutCents: 0,
      setup: { complete: false },
      requests: [],
    });
  });
});

describe('getPayouts — earnings math', () => {
  it('splits earnings by the release rule per event', async () => {
    const { prisma } = fakePrisma({
      earnedRows: [
        // Ended 30 days ago: fully released.
        { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 10000n },
        // Ended 5 days ago: 20% still held.
        { eventId: 'e-recent', endsAt: daysAgo(5), subtotalCents: 10000n },
        // Not ended: all pending.
        { eventId: 'e-live', endsAt: daysAgo(-10), subtotalCents: 5000n },
      ],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result.availableCents).toBe(10000 + 8000);
    expect(result.pendingCents).toBe(2000 + 5000);
  });

  it('subtracts derived absorbed fees from an event’s earnings', async () => {
    const { prisma } = fakePrisma({
      earnedRows: [
        { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 10000n },
      ],
      // Two $25.00 tickets on an absorb ticket type:
      // 2 × (8% × 2500 + 50) = 500.
      absorbedGroups: [{ eventId: 'e-old', subtotal: 25, quantity: 2n }],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result.availableCents).toBe(9500);
  });

  it('subtracts open and paid requests from available, not pending', async () => {
    const { prisma } = fakePrisma({
      earnedRows: [
        { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 10000n },
      ],
      requestSums: [
        { status: 'REQUESTED', _sum: { amountCents: 1000 } },
        { status: 'PAID', _sum: { amountCents: 3000 } },
        { status: 'CANCELLED', _sum: { amountCents: 9999 } },
        { status: 'REJECTED', _sum: { amountCents: 9999 } },
      ],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result.availableCents).toBe(6000);
    expect(result.paidOutCents).toBe(3000);
  });

  it('clamps a negative per-event earned at zero', async () => {
    const { prisma } = fakePrisma({
      earnedRows: [
        // 100 × $0.50 absorb tickets: derived fee 54¢ > 50¢ subtotal.
        { eventId: 'e-cheap', endsAt: daysAgo(30), subtotalCents: 5000n },
        { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 10000n },
      ],
      absorbedGroups: [{ eventId: 'e-cheap', subtotal: 0.5, quantity: 100n }],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result.availableCents).toBe(10000);
  });

  it('subtracts refunds from the event they belong to', async () => {
    const { prisma } = fakePrisma({
      earnedRows: [
        { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 10000n },
        { eventId: 'e-live', endsAt: daysAgo(-10), subtotalCents: 5000n },
      ],
      refundedRows: [
        { eventId: 'e-old', amountCents: 2500n },
        { eventId: 'e-live', amountCents: 1000n },
      ],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result.availableCents).toBe(7500);
    expect(result.pendingCents).toBe(4000);
  });

  it('lets a refund that returns an absorbed fee push an event below zero', async () => {
    const { prisma } = fakePrisma({
      earnedRows: [
        // One $25.00 absorb ticket: earned 2500 − 250 = 2250, refunded in
        // full with the fee, so this event owes 250.
        { eventId: 'e-refunded', endsAt: daysAgo(30), subtotalCents: 2500n },
        { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 10000n },
      ],
      absorbedGroups: [{ eventId: 'e-refunded', subtotal: 25, quantity: 1n }],
      refundedRows: [{ eventId: 'e-refunded', amountCents: 2500n }],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result.availableCents).toBe(9750);
  });

  it('takes a deficit out of released earnings, not pending', async () => {
    const { prisma } = fakePrisma({
      earnedRows: [
        { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 1000n },
        { eventId: 'e-live', endsAt: daysAgo(-10), subtotalCents: 5000n },
      ],
      refundedRows: [{ eventId: 'e-old', amountCents: 3000n }],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result.availableCents).toBe(0);
    expect(result.pendingCents).toBe(5000);
  });

  it('floors available at zero when payouts exceed released earnings', async () => {
    const { prisma } = fakePrisma({
      earnedRows: [
        { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 10000n },
      ],
      requestSums: [{ status: 'PAID', _sum: { amountCents: 15000 } }],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result.availableCents).toBe(0);
    expect(result.paidOutCents).toBe(15000);
  });

  it('releases a live event’s earnings under releaseAtSale', async () => {
    const { prisma } = fakePrisma({
      org: { ...DEFAULT_ORG, payoutReleaseAtSale: true },
      earnedRows: [
        { eventId: 'e-live', endsAt: daysAgo(-10), subtotalCents: 10000n },
      ],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    expect(result.availableCents).toBe(8000);
    expect(result.pendingCents).toBe(2000);
    expect(result.policy.releaseAtSale).toBe(true);
  });

  it('applies custom holdback overrides', async () => {
    const { prisma } = fakePrisma({
      org: {
        ...DEFAULT_ORG,
        payoutHoldbackPercent: 10,
        payoutHoldbackDays: 3,
      },
      earnedRows: [
        { eventId: 'e-a', endsAt: daysAgo(5), subtotalCents: 10000n },
        { eventId: 'e-b', endsAt: daysAgo(1), subtotalCents: 10000n },
      ],
    });

    const result = await getPayouts(prisma, OWNER, {}, NOW);
    // e-a is past the 3-day window; e-b holds 10%.
    expect(result.availableCents).toBe(10000 + 9000);
    expect(result.pendingCents).toBe(1000);
    expect(result.policy).toEqual({
      holdbackPercent: 10,
      holdbackDays: 3,
      releaseAtSale: false,
    });
  });
});

describe('requestPayout', () => {
  const readyOrg = { ...DEFAULT_ORG, ...SETUP_DONE };
  const withReleased = {
    org: readyOrg,
    earnedRows: [
      { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 10000n },
    ],
  };

  it('rejects an anonymous actor', async () => {
    const { prisma } = fakePrisma();
    await expect(
      requestPayout(prisma, { kind: 'anonymous' }, { amountCents: 100 })
    ).rejects.toThrow(UnauthorizedError);
  });

  it('rejects until payout setup is complete', async () => {
    const { prisma } = fakePrisma({
      org: { ...DEFAULT_ORG, payoutMeetingAt: new Date() },
    });
    await expect(
      requestPayout(prisma, OWNER, { amountCents: 100 }, NOW)
    ).rejects.toThrow(PayoutSetupIncompleteError);
  });

  it('rejects until the current terms are accepted, once meeting and bank are done', async () => {
    const stale = fakePrisma({
      org: { ...DEFAULT_ORG, ...SETUP_DONE, payoutTermsVersion: '2020-01-01' },
    });
    await expect(
      requestPayout(stale.prisma, OWNER, { amountCents: 100 }, NOW)
    ).rejects.toThrow(PayoutTermsNotAcceptedError);

    const never = fakePrisma({
      org: {
        ...DEFAULT_ORG,
        ...SETUP_DONE,
        payoutTermsAcceptedAt: null,
        payoutTermsVersion: null,
      },
    });
    await expect(
      requestPayout(never.prisma, OWNER, { amountCents: 100 }, NOW)
    ).rejects.toThrow(PayoutTermsNotAcceptedError);
  });

  it('rejects while another request is open', async () => {
    const { prisma } = fakePrisma({ ...withReleased, openCount: 1 });
    await expect(
      requestPayout(prisma, OWNER, { amountCents: 100 }, NOW)
    ).rejects.toThrow(PayoutRequestPendingError);
  });

  it('rejects an amount above the available balance', async () => {
    const { prisma } = fakePrisma(withReleased);
    await expect(
      requestPayout(prisma, OWNER, { amountCents: 10001 }, NOW)
    ).rejects.toThrow(InvalidPayoutAmountError);
  });

  it('checks the balance under the Organization ledger lock', async () => {
    const { prisma, queryRaw } = fakePrisma({
      org: { ...DEFAULT_ORG, ...SETUP_DONE },
      earnedRows: [
        { eventId: 'e-old', endsAt: daysAgo(30), subtotalCents: 10000n },
      ],
    });
    await requestPayout(prisma, OWNER, { amountCents: 5000 }, NOW);
    const sql = queryRaw.mock.calls.map(([strings]) => strings.join(''));
    expect(sql[0]).toContain('FOR UPDATE');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('creates the request with the org, actor, and amount', async () => {
    const { prisma, create } = fakePrisma(withReleased);
    const result = await requestPayout(
      prisma,
      OWNER,
      { amountCents: 10000, note: '  wire as usual  ' },
      NOW
    );

    expect(create.mock.calls[0][0].data).toMatchObject({
      organizationId: 'org-1',
      requestedByUserId: 'owner-1',
      amountCents: 10000,
      note: 'wire as usual',
    });
    expect(result.status).toBe('REQUESTED');
  });

  it('records the request with who asked and how much', async () => {
    const record = vi.fn();
    const { prisma } = fakePrisma(withReleased);
    const result = await requestPayout(
      prisma,
      OWNER,
      { amountCents: 10000 },
      NOW,
      { activity: { record } }
    );

    expect(record.mock.calls[0][0]).toMatchObject({
      action: 'organizer_payout_requested',
      actorUserId: 'owner-1',
      organizationId: 'org-1',
      details: { payout_request_id: result.id, amount_cents: 10000 },
    });
  });

  it('records nothing for a request that was refused', async () => {
    const record = vi.fn();
    const { prisma } = fakePrisma(withReleased);
    await expect(
      requestPayout(prisma, OWNER, { amountCents: 10001 }, NOW, {
        activity: { record },
      })
    ).rejects.toThrow();
    expect(record).not.toHaveBeenCalled();
  });

  it('rejects a user with no organization as setup-incomplete', async () => {
    const { prisma } = fakePrisma({ org: null });
    await expect(
      requestPayout(prisma, OWNER, { amountCents: 100 }, NOW)
    ).rejects.toThrow(PayoutSetupIncompleteError);
  });

  it('maps a unique-index race (P2002) to the pending-request error', async () => {
    const { prisma, create } = fakePrisma(withReleased);
    create.mockRejectedValue(
      Object.assign(new Error('unique constraint'), { code: 'P2002' })
    );
    await expect(
      requestPayout(prisma, OWNER, { amountCents: 100 }, NOW)
    ).rejects.toThrow(PayoutRequestPendingError);
  });
});

describe('cancelPayoutRequest', () => {
  it('only touches the actor’s own open request', async () => {
    const { prisma, updateMany } = fakePrisma();
    await cancelPayoutRequest(prisma, OWNER, { id: 'req-1' });

    expect(updateMany.mock.calls[0][0]).toEqual({
      where: {
        id: 'req-1',
        status: 'REQUESTED',
        organization: { id: 'org-1' },
      },
      data: { status: 'CANCELLED' },
    });
  });

  it('throws when there is nothing to cancel', async () => {
    const { prisma, updateMany } = fakePrisma();
    updateMany.mockResolvedValue({ count: 0 });
    await expect(
      cancelPayoutRequest(prisma, OWNER, { id: 'req-1' })
    ).rejects.toThrow(NotFoundError);
  });
});

describe('cancelPayoutRequest activity', () => {
  it('records the cancelled request', async () => {
    const record = vi.fn();
    const { prisma } = fakePrisma();
    await cancelPayoutRequest(
      prisma,
      OWNER,
      { id: 'req-1' },
      { activity: { record } }
    );
    expect(record.mock.calls[0][0]).toMatchObject({
      action: 'organizer_payout_request_cancelled',
      organizationId: 'org-1',
      details: { payout_request_id: 'req-1' },
    });
  });
});
