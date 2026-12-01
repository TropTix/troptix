import { ownedOrganizations } from './_shared/owned-organizations.fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@troptix/db';
import type { Actor } from '../trpc/context';
import type { TicketTypeInput } from '../contracts/organizer';
import {
  createTicketType,
  updateTicketType,
} from './organizer-ticket-type-write';
import {
  NotFoundError,
  PaidTicketingNotEnabledError,
  UnauthorizedError,
} from './_shared/errors';

const OWNER: Actor = { kind: 'user', userId: 'owner-1', role: 'PATRON' };

const input = (over: Partial<TicketTypeInput> = {}): TicketTypeInput => ({
  name: 'General Admission',
  priceCents: 0,
  capacity: 100,
  maxPurchasePerUser: 10,
  saleStartsAt: new Date('2026-08-01T00:00:00.000Z'),
  saleEndsAt: new Date('2026-08-10T00:00:00.000Z'),
  ticketingFees: 'PASS_TICKET_FEES',
  ...over,
});

function fakePrisma(
  opts: {
    paidEnabled?: boolean;
    org?: unknown;
    event?: unknown;
    ticketType?: unknown;
    platformOwner?: boolean;
  } = {}
) {
  const eventsFindFirst = vi
    .fn()
    .mockResolvedValue(opts.event === undefined ? { id: 'e1' } : opts.event);
  const ticketTypesFindFirst = vi
    .fn()
    .mockResolvedValue(
      opts.ticketType === undefined
        ? { id: 't1', price: 0, priceCents: 0 }
        : opts.ticketType
    );
  const ticketTypesCreate = vi.fn().mockResolvedValue({});
  const ticketTypesUpdate = vi.fn().mockResolvedValue({});

  const owned = ownedOrganizations();
  const prisma = {
    users: {
      findUnique: async () => ({
        isPlatformOwner: opts.platformOwner ?? false,
      }),
    },
    organization: {
      ...owned,
      findFirst: vi
        .fn()
        .mockResolvedValue(
          opts.org === undefined
            ? { id: 'org-1', paidTicketingEnabled: opts.paidEnabled ?? false }
            : opts.org
        ),
    },
    events: { findFirst: eventsFindFirst },
    ticketTypes: {
      findFirst: ticketTypesFindFirst,
      create: ticketTypesCreate,
      update: ticketTypesUpdate,
    },
  } as unknown as PrismaClient;

  return {
    prisma,
    ownedFindMany: owned.findMany,
    eventsFindFirst,
    ticketTypesFindFirst,
    ticketTypesCreate,
    ticketTypesUpdate,
  };
}

describe('createTicketType', () => {
  it('rejects an anonymous actor', async () => {
    const { prisma } = fakePrisma();
    await expect(
      createTicketType(prisma, { kind: 'anonymous' }, 'e1', input())
    ).rejects.toThrow(UnauthorizedError);
  });

  it('scopes the event to the acting organizer and live events', async () => {
    const { prisma, eventsFindFirst } = fakePrisma();
    await createTicketType(prisma, OWNER, 'e1', input());
    expect(eventsFindFirst.mock.calls[0][0].where).toMatchObject({
      id: 'e1',
      organizationId: 'org-1',
      deletedAt: null,
    });
  });

  it('throws NotFound for an event the organizer does not own, before any write', async () => {
    const { prisma, ticketTypesCreate } = fakePrisma({ event: null });
    await expect(
      createTicketType(prisma, OWNER, 'e1', input())
    ).rejects.toThrow(NotFoundError);
    expect(ticketTypesCreate).not.toHaveBeenCalled();
  });

  it('gates a paid ticket on the org flag — including when no org exists yet', async () => {
    for (const org of [{ id: 'org-1', paidTicketingEnabled: false }, null]) {
      const { prisma, ticketTypesCreate } = fakePrisma({ org });
      await expect(
        createTicketType(prisma, OWNER, 'e1', input({ priceCents: 2500 }))
      ).rejects.toThrow(PaidTicketingNotEnabledError);
      expect(ticketTypesCreate).not.toHaveBeenCalled();
    }
  });

  it('stores the access code trimmed and uppercased', async () => {
    const { prisma, ticketTypesCreate } = fakePrisma({ paidEnabled: true });
    await createTicketType(
      prisma,
      OWNER,
      'e1',
      input({ priceCents: 2550, accessCode: '  vipList ' })
    );

    expect(ticketTypesCreate.mock.calls[0][0].data.accessCode).toBe('VIPLIST');
  });

  it('writes the row with cents, the legacy float, the enum, and a null accessCode', async () => {
    const { prisma, ticketTypesCreate } = fakePrisma({ paidEnabled: true });
    const { ticketTypeId } = await createTicketType(
      prisma,
      OWNER,
      'e1',
      input({ priceCents: 2550, accessCode: '' })
    );

    expect(ticketTypesCreate.mock.calls[0][0].data).toMatchObject({
      id: ticketTypeId,
      eventId: 'e1',
      name: 'General Admission',
      ticketType: 'PAID',
      priceCents: 2550,
      price: 25.5,
      accessCode: null,
    });
  });
});

describe('ticket type writes through View-as', () => {
  const viewAs = { viewAsOrganizerUserId: 'organizer-2' };

  it('lets a Platform Owner write in the viewed organizer’s scope and records it', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { prisma, ownedFindMany, ticketTypesCreate, ticketTypesUpdate } =
      fakePrisma({ platformOwner: true });

    await createTicketType(prisma, OWNER, 'e1', input(), viewAs);
    await updateTicketType(prisma, OWNER, 'e1', 't1', input(), viewAs);

    for (const call of ownedFindMany.mock.calls as unknown as [
      { where: unknown },
    ][]) {
      expect(call[0].where).toEqual({ ownerUserId: 'organizer-2' });
    }
    expect(ticketTypesCreate).toHaveBeenCalledOnce();
    expect(ticketTypesUpdate).toHaveBeenCalledOnce();
    expect(info.mock.calls.map(([line]) => JSON.parse(line))).toMatchObject([
      {
        audit: 'platform_owner_write',
        action: 'createTicketType',
        platformOwnerUserId: 'owner-1',
        organizerUserId: 'organizer-2',
        eventId: 'e1',
      },
      {
        audit: 'platform_owner_write',
        action: 'updateTicketType',
        platformOwnerUserId: 'owner-1',
        organizerUserId: 'organizer-2',
        ticketTypeId: 't1',
      },
    ]);
    info.mockRestore();
  });

  it('keeps anyone else in their own scope, whatever they ask to view as', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { prisma, ownedFindMany } = fakePrisma({ platformOwner: false });

    await createTicketType(prisma, OWNER, 'e1', input(), viewAs);
    await updateTicketType(prisma, OWNER, 'e1', 't1', input(), viewAs);

    for (const call of ownedFindMany.mock.calls as unknown as [
      { where: unknown },
    ][]) {
      expect(call[0].where).toEqual({ ownerUserId: 'owner-1' });
    }
    expect(info).not.toHaveBeenCalled();
    info.mockRestore();
  });
});

describe('updateTicketType', () => {
  it('scopes ownership through the owning event', async () => {
    const { prisma, ticketTypesFindFirst } = fakePrisma();
    await updateTicketType(prisma, OWNER, 'e1', 't1', input());
    expect(ticketTypesFindFirst.mock.calls[0][0].where).toMatchObject({
      id: 't1',
      eventId: 'e1',
      event: { organizationId: 'org-1', deletedAt: null },
    });
  });

  it('throws NotFound for a ticket type the organizer does not own', async () => {
    const { prisma, ticketTypesUpdate } = fakePrisma({ ticketType: null });
    await expect(
      updateTicketType(prisma, OWNER, 'e1', 't1', input())
    ).rejects.toThrow(NotFoundError);
    expect(ticketTypesUpdate).not.toHaveBeenCalled();
  });

  it('gates the free → paid transition for an unapproved org', async () => {
    const { prisma, ticketTypesUpdate } = fakePrisma({ paidEnabled: false });
    await expect(
      updateTicketType(prisma, OWNER, 'e1', 't1', input({ priceCents: 100 }))
    ).rejects.toThrow(PaidTicketingNotEnabledError);
    expect(ticketTypesUpdate).not.toHaveBeenCalled();
  });

  it('leaves an already-paid row editable for an unapproved org (grandfathering)', async () => {
    const { prisma, ticketTypesUpdate } = fakePrisma({
      paidEnabled: false,
      ticketType: { id: 't1', price: 25, priceCents: 2500 },
    });
    await updateTicketType(
      prisma,
      OWNER,
      'e1',
      't1',
      input({ priceCents: 2500, capacity: 200 })
    );
    expect(ticketTypesUpdate.mock.calls[0][0].data).toMatchObject({
      capacity: 200,
      priceCents: 2500,
    });
  });

  it('grandfathers a legacy paid row that has only the float price', async () => {
    const { prisma, ticketTypesUpdate } = fakePrisma({
      paidEnabled: false,
      ticketType: { id: 't1', price: 25, priceCents: null },
    });
    await updateTicketType(
      prisma,
      OWNER,
      'e1',
      't1',
      input({ priceCents: 2500 })
    );
    expect(ticketTypesUpdate).toHaveBeenCalled();
  });

  it('updates the row fields, FREE when repriced to zero', async () => {
    const { prisma, ticketTypesUpdate } = fakePrisma();
    await updateTicketType(
      prisma,
      OWNER,
      'e1',
      't1',
      input({ priceCents: 0, name: 'RSVP List' })
    );

    const call = ticketTypesUpdate.mock.calls[0][0];
    expect(call.where).toEqual({ id: 't1' });
    expect(call.data).toMatchObject({
      name: 'RSVP List',
      ticketType: 'FREE',
      priceCents: 0,
      price: 0,
    });
    expect(call.data.id).toBeUndefined();
    expect(call.data.eventId).toBeUndefined();
  });
});

describe('ticket type activity', () => {
  const stored = {
    id: 't1',
    price: 0,
    priceCents: 0,
    name: 'General Admission',
    description: '',
    ticketType: 'FREE',
    capacity: 100,
    maxPurchasePerUser: 10,
    saleStartsAt: new Date('2026-08-01T00:00:00.000Z'),
    saleEndsAt: new Date('2026-08-10T00:00:00.000Z'),
    ticketingFees: 'PASS_TICKET_FEES',
    accessCode: null,
  };

  it('records a new ticket type with who added it and what was written', async () => {
    const record = vi.fn();
    const { prisma } = fakePrisma();
    const { ticketTypeId } = await createTicketType(
      prisma,
      OWNER,
      'e1',
      input(),
      { activity: { record } }
    );

    expect(record).toHaveBeenCalledOnce();
    expect(record.mock.calls[0][0]).toMatchObject({
      action: 'organizer_ticket_type_created',
      actorUserId: 'owner-1',
      organizerUserId: 'owner-1',
      organizationId: 'org-1',
      eventId: 'e1',
      ticketTypeId,
      ticketTypeName: 'General Admission',
      values: { capacity: 100, priceCents: 0 },
    });
    expect(record.mock.calls[0][0].values).not.toHaveProperty('price');
  });

  it('records only the fields an edit changed, before and after', async () => {
    const record = vi.fn();
    const { prisma } = fakePrisma({ ticketType: stored });
    await updateTicketType(
      prisma,
      OWNER,
      'e1',
      't1',
      input({ capacity: 250, name: 'Early Bird' }),
      { activity: { record } }
    );

    expect(record.mock.calls[0][0]).toMatchObject({
      action: 'organizer_ticket_type_updated',
      ticketTypeId: 't1',
      ticketTypeName: 'Early Bird',
    });
    expect(record.mock.calls[0][0].changes).toEqual({
      name: { from: 'General Admission', to: 'Early Bird' },
      capacity: { from: 100, to: 250 },
    });
  });

  it('records nothing for a save that changed nothing', async () => {
    const record = vi.fn();
    const { prisma } = fakePrisma({ ticketType: stored });
    await updateTicketType(prisma, OWNER, 'e1', 't1', input(), {
      activity: { record },
    });
    expect(record).not.toHaveBeenCalled();
  });

  it('names the Platform Owner as the actor under View-as', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const record = vi.fn();
    const { prisma } = fakePrisma({ platformOwner: true });
    await createTicketType(prisma, OWNER, 'e1', input(), {
      viewAsOrganizerUserId: 'organizer-2',
      activity: { record },
    });
    expect(record.mock.calls[0][0]).toMatchObject({
      actorUserId: 'owner-1',
      organizerUserId: 'organizer-2',
    });
    info.mockRestore();
  });

  it('keeps the write when the capture fails', async () => {
    const record = vi.fn().mockRejectedValue(new Error('posthog down'));
    const { prisma, ticketTypesCreate } = fakePrisma();
    await expect(
      createTicketType(prisma, OWNER, 'e1', input(), { activity: { record } })
    ).resolves.toMatchObject({ ticketTypeId: expect.any(String) });
    expect(ticketTypesCreate).toHaveBeenCalledOnce();
  });
});
