import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@troptix/db';
import type { Actor } from '../trpc/context';
import { listPlatformRefunds } from './platform-refunds';
import { UnauthorizedError } from './_shared/errors';

const STAFF: Actor = { kind: 'user', userId: 'staff-1', role: 'PATRON' };
const NOW = new Date('2026-12-01T12:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  createdAt: new Date('2026-11-30T10:00:00Z'),
  status: 'SUCCEEDED',
  amountCents: 4500,
  feeRefunded: false,
  reason: 'Sick',
  issuedByUserId: 'owner-1',
  issuedBy: {
    name: null,
    firstName: 'Jordan',
    lastName: 'Reid',
    email: 'jordan@x.com',
    isPlatformOwner: false,
  },
  tickets: [{ ticketType: { name: 'GA' } }, { ticketType: { name: 'GA' } }],
  order: {
    id: 'o1',
    event: {
      id: 'e1',
      name: 'Boat Party',
      organization: { displayName: 'On Deck Events', ownerUserId: 'owner-1' },
    },
  },
  ...over,
});

function fakePrisma(opts: {
  platformOwner?: boolean;
  rows?: unknown[];
  recent?: unknown[];
}) {
  const findMany = vi
    .fn()
    .mockResolvedValueOnce(opts.rows ?? [])
    .mockResolvedValueOnce(opts.recent ?? []);
  const prisma = {
    users: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ isPlatformOwner: opts.platformOwner ?? true }),
    },
    refund: { findMany },
  } as unknown as PrismaClient;
  return { prisma, findMany };
}

describe('listPlatformRefunds', () => {
  it('marks a refund a Platform Owner issued on someone else’s Organization', async () => {
    const staff = {
      name: 'Staff',
      firstName: null,
      lastName: null,
      email: 'staff@usetroptix.com',
      isPlatformOwner: true,
    };
    const { prisma } = fakePrisma({
      rows: [
        row({ id: 'via-view-as', issuedByUserId: 'staff-1', issuedBy: staff }),
        row({ id: 'own-org', issuedByUserId: 'owner-1', issuedBy: staff }),
      ],
    });
    const { rows } = await listPlatformRefunds(prisma, STAFF, 'all', NOW);
    expect(rows.map((r) => [r.id, r.issuedByPlatformOwner])).toEqual([
      ['via-view-as', true],
      ['own-org', false],
    ]);
  });

  it('is for Platform Owners only', async () => {
    const { prisma, findMany } = fakePrisma({ platformOwner: false });
    await expect(listPlatformRefunds(prisma, STAFF)).rejects.toThrow(
      UnauthorizedError
    );
    expect(findMany).not.toHaveBeenCalled();
  });

  it('shapes each refund with its Organization, order and issuer', async () => {
    const { prisma } = fakePrisma({ rows: [row()] });
    const { rows } = await listPlatformRefunds(prisma, STAFF, 'all', NOW);
    expect(rows).toEqual([
      {
        id: 'r1',
        createdAt: '2026-11-30T10:00:00.000Z',
        status: 'SUCCEEDED',
        amountCents: 4500,
        feeRefunded: false,
        reason: 'Sick',
        organizationName: 'On Deck Events',
        ownerUserId: 'owner-1',
        eventId: 'e1',
        eventName: 'Boat Party',
        orderId: 'o1',
        tickets: [{ name: 'GA', quantity: 2 }],
        issuedBy: 'Jordan Reid',
        issuedByPlatformOwner: false,
      },
    ]);
  });

  it('filters by status and caps the read, newest first', async () => {
    const { prisma, findMany } = fakePrisma({});
    await listPlatformRefunds(prisma, STAFF, 'FAILED', NOW);
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { status: 'FAILED' },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  });

  it('totals the last 30 days without failed refunds', async () => {
    const { prisma, findMany } = fakePrisma({
      recent: [
        { amountCents: 4500, order: { event: { organizationId: 'org-1' } } },
        { amountCents: 9000, order: { event: { organizationId: 'org-1' } } },
        { amountCents: 2000, order: { event: { organizationId: 'org-2' } } },
      ],
    });
    const { last30Days } = await listPlatformRefunds(prisma, STAFF, 'all', NOW);
    expect(last30Days).toEqual({
      count: 3,
      amountCents: 15500,
      organizationCount: 2,
    });
    expect(findMany.mock.calls[1][0].where).toEqual({
      createdAt: { gte: new Date('2026-11-01T12:00:00Z') },
      status: { not: 'FAILED' },
    });
  });
});
