// `updateEvent` touches event fields only — ticket-type editing belongs to
// the ticket-type write seam, not here.
import type { PrismaClient } from '@troptix/db';
import { Prisma } from '@troptix/db';
import type { Actor } from '../trpc/context';
import { ORGANIZER_EVENTS } from '../contracts/analytics';
import {
  createEventInputSchema,
  updateEventInputSchema,
  type CreateEventInput,
  type UpdateEventInput,
} from '../contracts/organizer';
import { generateId } from './_shared/ids';
import { ConflictError, NotFoundError } from './_shared/errors';
import {
  compactValues,
  diffFields,
  recordOrganizerActivity,
  type ActivityOption,
} from './_shared/organizer-activity';
import { assertPaidTicketingAllowed } from './_shared/paid-ticketing';
import { ticketTypeWriteFields } from './_shared/ticket-type-fields';
import {
  eventsInScope,
  resolveOrganizerScope,
  type OrganizerScope,
} from './organizer-scope';
import { ensureOrganizationForUser } from './organizations';

export async function createEvent(
  prisma: PrismaClient,
  actor: Actor,
  input: CreateEventInput,
  options: ActivityOption = {}
): Promise<{ eventId: string }> {
  const data = createEventInputSchema.parse(input);
  const scope = await resolveOrganizerScope(prisma, actor);

  const org = await resolveOrganization(prisma, scope);
  const ticketTypes = data.ticketTypes ?? [];
  assertPaidTicketingAllowed(org, ticketTypes);

  const eventId = generateId();
  const ticketTypeRows = ticketTypes.map((ticketType) => ({
    id: generateId(),
    eventId,
    ...ticketTypeWriteFields(ticketType),
  }));

  await prisma.$transaction(async (tx) => {
    await tx.events.create({
      data: {
        id: eventId,
        organizerUserId: scope.userId,
        organizationId: org.id,
        isDraft: true,
        organizer: org.displayName,
        ...eventFields(data),
      },
    });

    if (ticketTypeRows.length > 0) {
      await tx.ticketTypes.createMany({ data: ticketTypeRows });
    }
  });

  // The org is resolved after the scope, so a first event has no scoped org yet.
  const actingScope = { ...scope, organizationId: org.id };
  await recordOrganizerActivity(options.activity, actor, actingScope, {
    action: ORGANIZER_EVENTS.eventCreated,
    eventId,
    eventName: data.name,
    values: compactValues(loggedEventValues(data)),
  });
  for (const row of ticketTypeRows) {
    const { id, eventId: _eventId, price: _price, ...values } = row;
    await recordOrganizerActivity(options.activity, actor, actingScope, {
      action: ORGANIZER_EVENTS.ticketTypeCreated,
      eventId,
      eventName: data.name,
      ticketTypeId: id,
      ticketTypeName: values.name,
      values: compactValues(values),
    });
  }

  return { eventId };
}

export async function updateEvent(
  prisma: PrismaClient,
  actor: Actor,
  eventId: string,
  input: UpdateEventInput,
  options: ActivityOption = {}
): Promise<{ organizationSlug: string }> {
  const data = updateEventInputSchema.parse(input);
  const scope = await resolveOrganizerScope(prisma, actor);

  const event = await prisma.events.findFirst({
    where: { id: eventId, ...eventsInScope(scope) },
    select: {
      ...loggedEventFields,
      organization: { select: { slug: true, displayName: true } },
    },
  });
  if (!event) {
    throw new NotFoundError('Event not found');
  }
  // A new zone must also move every sale window, which this does not do.
  if (event.timeZone && event.timeZone !== data.timeZone) {
    throw new ConflictError("An event's time zone can't be changed yet.");
  }

  await prisma.events.update({
    where: { id: eventId },
    data: { organizer: event.organization.displayName, ...eventFields(data) },
  });

  const changes = diffFields(event, loggedEventValues(data));
  if (Object.keys(changes).length > 0) {
    await recordOrganizerActivity(options.activity, actor, scope, {
      action: ORGANIZER_EVENTS.eventUpdated,
      eventId,
      eventName: data.name,
      changes,
    });
  }

  return { organizationSlug: event.organization.slug };
}

async function resolveOrganization(
  prisma: PrismaClient,
  scope: OrganizerScope
) {
  if (scope.organizationId) {
    const org = await prisma.organization.findUnique({
      where: { id: scope.organizationId },
    });
    if (org) return org;
  }
  const user = await prisma.users.findUnique({
    where: { id: scope.userId },
    select: { email: true },
  });
  return ensureOrganizationForUser(prisma, {
    ownerUserId: scope.userId,
    displayName: user?.email ?? '',
  });
}

const loggedEventFields = {
  name: true,
  description: true,
  isPrivate: true,
  hidePrice: true,
  startsAt: true,
  endsAt: true,
  timeZone: true,
  venue: true,
  address: true,
  country: true,
  countryCode: true,
  latitude: true,
  longitude: true,
  imageUrl: true,
  pageTheme: true,
  flyerPalette: true,
} satisfies Prisma.EventsSelect;

function loggedEventValues(data: UpdateEventInput) {
  return { ...eventFields(data), flyerPalette: data.flyerPalette };
}

function eventFields(data: UpdateEventInput) {
  return {
    name: data.name,
    description: data.description ?? '',
    isPrivate: data.isPrivate,
    hidePrice: data.hidePrice,
    startsAt: data.startsAt,
    endsAt: data.endsAt,
    timeZone: data.timeZone,
    venue: data.venue,
    address: data.address,
    country: data.country,
    countryCode: data.countryCode,
    latitude: data.latitude,
    longitude: data.longitude,
    imageUrl: data.imageUrl,
    pageTheme: data.pageTheme,
    // Omitted (undefined) leaves the stored palette untouched; an explicit
    // null clears it (flyer removed) — Prisma needs DbNull for that.
    flyerPalette:
      data.flyerPalette === undefined
        ? undefined
        : (data.flyerPalette ?? Prisma.DbNull),
  };
}
