import { ownedOrganizations } from './_shared/owned-organizations.fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@troptix/db';
import type { Actor } from '../trpc/context';
import type { CreateEventInput } from '../contracts/organizer';
import { createEvent, updateEvent } from './organizer-event-write';
import {
  ConflictError,
  NotFoundError,
  PaidTicketingNotEnabledError,
  UnauthorizedError,
} from './_shared/errors';
import { assertPaidTicketingAllowed } from './_shared/paid-ticketing';

const OWNER: Actor = { kind: 'user', userId: 'owner-1', role: 'PATRON' };

const STARTS = new Date('2026-09-01T20:00:00.000Z');
const ENDS = new Date('2026-09-02T02:00:00.000Z');

const baseInput = (over: Partial<CreateEventInput> = {}): CreateEventInput => ({
  name: 'Sunset Cruise',
  description: 'Boat party',
  startsAt: STARTS,
  endsAt: ENDS,
  timeZone: 'America/Jamaica',
  venue: 'Pier 9',
  address: '9 Harbour Street, Kingston',
  ticketTypes: [],
  ...over,
});

const ticket = (priceCents: number) => ({
  name: 'General Admission',
  priceCents,
  capacity: 100,
  maxPurchasePerUser: 10,
  saleStartsAt: new Date('2026-08-01T00:00:00.000Z'),
  saleEndsAt: ENDS,
  ticketingFees: 'PASS_TICKET_FEES' as const,
});

function fakePrisma(opts: { paidEnabled?: boolean; event?: unknown } = {}) {
  const org = {
    id: 'org-1',
    ownerUserId: 'owner-1',
    slug: 'eman-events',
    displayName: 'Eman Events',
    paidTicketingEnabled: opts.paidEnabled ?? false,
  };

  const eventsCreate = vi.fn().mockResolvedValue({});
  const ticketTypesCreateMany = vi.fn().mockResolvedValue({ count: 0 });
  const eventsFindFirst = vi.fn().mockResolvedValue(
    opts.event === undefined
      ? {
          id: 'e1',
          organization: { slug: 'eman-events', displayName: 'Eman Events' },
        }
      : opts.event
  );
  const eventsUpdate = vi.fn().mockResolvedValue({});

  const prisma = {
    users: {
      findUnique: vi.fn().mockResolvedValue({ email: 'o@b.com' }),
    },
    organization: {
      ...ownedOrganizations(),
      findFirst: vi.fn().mockResolvedValue(org),
      findUnique: vi.fn().mockResolvedValue(org),
    },
    events: { findFirst: eventsFindFirst, update: eventsUpdate },
    $transaction: vi.fn(
      async (fn: (tx: unknown) => Promise<unknown>) =>
        await fn({
          events: { create: eventsCreate },
          ticketTypes: { createMany: ticketTypesCreateMany },
        })
    ),
  } as unknown as PrismaClient;

  return {
    prisma,
    eventsCreate,
    ticketTypesCreateMany,
    eventsFindFirst,
    eventsUpdate,
  };
}

describe('assertPaidTicketingAllowed', () => {
  it('lets any price through for an approved org', () => {
    expect(() =>
      assertPaidTicketingAllowed({ paidTicketingEnabled: true }, [
        { priceCents: 5000 },
      ])
    ).not.toThrow();
  });

  it('lets free tickets through for an unapproved org', () => {
    expect(() =>
      assertPaidTicketingAllowed({ paidTicketingEnabled: false }, [
        { priceCents: 0 },
      ])
    ).not.toThrow();
  });

  it('rejects a priced ticket for an unapproved org', () => {
    expect(() =>
      assertPaidTicketingAllowed({ paidTicketingEnabled: false }, [
        { priceCents: 0 },
        { priceCents: 1 },
      ])
    ).toThrow(PaidTicketingNotEnabledError);
  });
});

describe('createEvent', () => {
  it('rejects an anonymous actor', async () => {
    const { prisma } = fakePrisma();
    await expect(
      createEvent(prisma, { kind: 'anonymous' }, baseInput())
    ).rejects.toThrow(UnauthorizedError);
  });

  it('rejects a paid ticket when the org is not approved, before any write', async () => {
    const { prisma, eventsCreate } = fakePrisma({ paidEnabled: false });
    await expect(
      createEvent(prisma, OWNER, baseInput({ ticketTypes: [ticket(2500)] }))
    ).rejects.toThrow(PaidTicketingNotEnabledError);
    expect(eventsCreate).not.toHaveBeenCalled();
  });

  it('creates the event owned by the actor, as a draft, with the org brand mirrored', async () => {
    const { prisma, eventsCreate } = fakePrisma();
    const { eventId } = await createEvent(
      prisma,
      OWNER,
      baseInput({ isPrivate: true })
    );

    const data = eventsCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({
      id: eventId,
      organizerUserId: 'owner-1',
      organizationId: 'org-1',
      organizer: 'Eman Events',
      isDraft: true,
      isPrivate: true,
      name: 'Sunset Cruise',
      timeZone: 'America/Jamaica',
    });
    expect(data.startsAt).toStrictEqual(STARTS);
    expect(data.endsAt).toStrictEqual(ENDS);
  });

  it('writes ticket types with both integer cents and the legacy float', async () => {
    const { prisma, ticketTypesCreateMany } = fakePrisma({ paidEnabled: true });
    await createEvent(
      prisma,
      OWNER,
      baseInput({ ticketTypes: [ticket(2550), ticket(0)] })
    );

    const rows = ticketTypesCreateMany.mock.calls[0][0].data;
    expect(rows[0]).toMatchObject({
      priceCents: 2550,
      price: 25.5,
      ticketType: 'PAID',
      capacity: 100,
      maxPurchasePerUser: 10,
      ticketingFees: 'PASS_TICKET_FEES',
    });
    expect(rows[1]).toMatchObject({
      priceCents: 0,
      price: 0,
      ticketType: 'FREE',
    });
  });

  it('rejects an event that ends before it starts', async () => {
    const { prisma } = fakePrisma();
    await expect(
      createEvent(prisma, OWNER, baseInput({ startsAt: ENDS, endsAt: STARTS }))
    ).rejects.toThrow();
  });
});

describe('updateEvent', () => {
  const { ticketTypes: _ignored, ...updateInput } = baseInput();

  it('scopes the ownership check to the acting organizer and live events', async () => {
    const { prisma, eventsFindFirst } = fakePrisma();
    await updateEvent(prisma, OWNER, 'e1', updateInput);
    expect(eventsFindFirst.mock.calls[0][0].where).toMatchObject({
      id: 'e1',
      organizationId: 'org-1',
      deletedAt: null,
    });
  });

  it('throws NotFound for an event the organizer does not own', async () => {
    const { prisma, eventsUpdate } = fakePrisma({ event: null });
    await expect(updateEvent(prisma, OWNER, 'e1', updateInput)).rejects.toThrow(
      NotFoundError
    );
    expect(eventsUpdate).not.toHaveBeenCalled();
  });

  it('updates event fields only, keeping the event in its organization, dates verbatim', async () => {
    const { prisma, eventsUpdate } = fakePrisma();
    await updateEvent(prisma, OWNER, 'e1', {
      ...updateInput,
      name: 'Renamed Cruise',
      isPrivate: true,
    });

    const call = eventsUpdate.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'e1' });
    expect(call.data).toMatchObject({
      name: 'Renamed Cruise',
      organizer: 'Eman Events',
      isPrivate: true,
    });
    expect(call.data.startsAt).toStrictEqual(STARTS);
    expect(call.data.endsAt).toStrictEqual(ENDS);
    expect(call.data.ticketTypes).toBeUndefined();
  });

  it('writes hidePrice when given and leaves it untouched when omitted', async () => {
    const { prisma, eventsUpdate } = fakePrisma();
    await updateEvent(prisma, OWNER, 'e1', { ...updateInput, hidePrice: true });
    expect(eventsUpdate.mock.calls[0][0].data.hidePrice).toBe(true);

    await updateEvent(prisma, OWNER, 'e1', updateInput);
    expect(eventsUpdate.mock.calls[1][0].data.hidePrice).toBeUndefined();
  });

  it('writes the zone onto an event that has none', async () => {
    const { prisma, eventsUpdate } = fakePrisma({
      event: {
        id: 'e1',
        timeZone: null,
        organization: { slug: 'eman-events', displayName: 'Eman Events' },
      },
    });
    await updateEvent(prisma, OWNER, 'e1', updateInput);
    expect(eventsUpdate.mock.calls[0][0].data.timeZone).toBe('America/Jamaica');
  });

  it('refuses to change a stored zone', async () => {
    const { prisma, eventsUpdate } = fakePrisma({
      event: {
        id: 'e1',
        timeZone: 'America/New_York',
        organization: { slug: 'eman-events', displayName: 'Eman Events' },
      },
    });
    await expect(updateEvent(prisma, OWNER, 'e1', updateInput)).rejects.toThrow(
      ConflictError
    );
    expect(eventsUpdate).not.toHaveBeenCalled();
  });

  it('rejects a zone Intl does not know', async () => {
    const { prisma, eventsUpdate } = fakePrisma();
    await expect(
      updateEvent(prisma, OWNER, 'e1', {
        ...updateInput,
        timeZone: 'Mars/Olympus_Mons',
      })
    ).rejects.toThrow('Unknown time zone.');
    expect(eventsUpdate).not.toHaveBeenCalled();
  });

  it('leaves isPrivate untouched when omitted', async () => {
    const { prisma, eventsUpdate } = fakePrisma();
    await updateEvent(prisma, OWNER, 'e1', updateInput);
    expect(eventsUpdate.mock.calls[0][0].data.isPrivate).toBeUndefined();
  });
});

describe('event activity', () => {
  const { ticketTypes: _ignored, ...updateInput } = baseInput();
  const stored = {
    id: 'e1',
    name: 'Sunset Cruise',
    description: 'Boat party',
    isPrivate: false,
    hidePrice: false,
    startsAt: STARTS,
    endsAt: ENDS,
    timeZone: 'America/Jamaica',
    venue: 'Pier 9',
    address: '9 Harbour Street, Kingston',
    country: null,
    countryCode: null,
    latitude: null,
    longitude: null,
    imageUrl: null,
    pageTheme: null,
    flyerPalette: null,
    organization: { slug: 'eman-events', displayName: 'Eman Events' },
  };

  it('records a new event, then each ticket type created with it', async () => {
    const record = vi.fn();
    const { prisma, ticketTypesCreateMany } = fakePrisma();
    const { eventId } = await createEvent(
      prisma,
      OWNER,
      baseInput({ ticketTypes: [ticket(0)] }),
      { activity: { record } }
    );

    const [created, ticketType] = record.mock.calls.map(([call]) => call);
    expect(created).toMatchObject({
      action: 'organizer_event_created',
      actorUserId: 'owner-1',
      organizationId: 'org-1',
      eventId,
      eventName: 'Sunset Cruise',
    });
    expect(ticketType).toMatchObject({
      action: 'organizer_ticket_type_created',
      eventId,
      ticketTypeId: ticketTypesCreateMany.mock.calls[0][0].data[0].id,
      ticketTypeName: 'General Admission',
    });
  });

  it('records only the fields an edit changed, before and after', async () => {
    const record = vi.fn();
    const { prisma } = fakePrisma({ event: stored });
    await updateEvent(
      prisma,
      OWNER,
      'e1',
      { ...updateInput, venue: 'Pier 12' },
      { activity: { record } }
    );

    expect(record.mock.calls[0][0]).toMatchObject({
      action: 'organizer_event_updated',
      eventId: 'e1',
      changes: { venue: { from: 'Pier 9', to: 'Pier 12' } },
    });
    expect(Object.keys(record.mock.calls[0][0].changes)).toEqual(['venue']);
  });

  it('records nothing for a save that changed nothing', async () => {
    const record = vi.fn();
    const { prisma } = fakePrisma({ event: stored });
    await updateEvent(prisma, OWNER, 'e1', updateInput, {
      activity: { record },
    });
    expect(record).not.toHaveBeenCalled();
  });
});
