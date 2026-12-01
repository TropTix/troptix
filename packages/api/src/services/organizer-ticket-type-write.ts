// Capacity may deliberately be edited below `sold` — it stops further sales
// and corrupts nothing, so no guard belongs here.
import type { PrismaClient } from '@troptix/db';
import type { Actor } from '../trpc/context';
import { ORGANIZER_EVENTS } from '../contracts/analytics';
import {
  ticketTypeInputSchema,
  type TicketTypeInput,
  type ViewAsInput,
} from '../contracts/organizer';
import { NotFoundError } from './_shared/errors';
import { requireOwnedEvent } from './_shared/owned-event';
import { generateId } from './_shared/ids';
import {
  compactValues,
  diffFields,
  recordOrganizerActivity,
  type ActivityOption,
} from './_shared/organizer-activity';
import { toCents } from './_shared/organizerMapping';
import { assertPaidTicketingAllowed } from './_shared/paid-ticketing';
import { ticketTypeWriteFields } from './_shared/ticket-type-fields';
import {
  eventsInScope,
  logPlatformOwnerWrite,
  organizationInScope,
  resolveOrganizerScope,
} from './organizer-scope';

export async function createTicketType(
  prisma: PrismaClient,
  actor: Actor,
  eventId: string,
  input: TicketTypeInput,
  options: ViewAsInput & ActivityOption = {}
): Promise<{ ticketTypeId: string }> {
  const data = ticketTypeInputSchema.parse(input);
  const scope = await resolveOrganizerScope(
    prisma,
    actor,
    options.viewAsOrganizerUserId
  );

  const [, org] = await Promise.all([
    requireOwnedEvent(prisma, scope, eventId),
    prisma.organization.findFirst({ where: organizationInScope(scope) }),
  ]);
  assertPaidTicketingAllowed(
    { paidTicketingEnabled: org?.paidTicketingEnabled ?? false },
    [data]
  );

  const ticketTypeId = generateId();
  const fields = ticketTypeWriteFields(data);
  await prisma.ticketTypes.create({
    data: { id: ticketTypeId, eventId, ...fields },
  });
  logPlatformOwnerWrite(actor, scope, 'createTicketType', {
    eventId,
    ticketTypeId,
  });
  await recordOrganizerActivity(options.activity, actor, scope, {
    action: ORGANIZER_EVENTS.ticketTypeCreated,
    eventId,
    ticketTypeId,
    ticketTypeName: fields.name,
    values: compactValues(loggedValues(fields)),
  });

  return { ticketTypeId };
}

export async function updateTicketType(
  prisma: PrismaClient,
  actor: Actor,
  eventId: string,
  ticketTypeId: string,
  input: TicketTypeInput,
  options: ViewAsInput & ActivityOption = {}
): Promise<void> {
  const data = ticketTypeInputSchema.parse(input);
  const scope = await resolveOrganizerScope(
    prisma,
    actor,
    options.viewAsOrganizerUserId
  );

  const [owned, org] = await Promise.all([
    prisma.ticketTypes.findFirst({
      where: {
        id: ticketTypeId,
        eventId,
        event: eventsInScope(scope),
      },
      select: {
        id: true,
        price: true,
        priceCents: true,
        name: true,
        description: true,
        ticketType: true,
        capacity: true,
        maxPurchasePerUser: true,
        saleStartsAt: true,
        saleEndsAt: true,
        ticketingFees: true,
        accessCode: true,
      },
    }),
    prisma.organization.findFirst({ where: organizationInScope(scope) }),
  ]);
  if (!owned) {
    throw new NotFoundError('Ticket type not found');
  }
  // Only the free → paid transition is gated: a row already paid stays
  // editable even if the org lost — or never had — approval.
  const storedPriceCents = owned.priceCents ?? toCents(owned.price);
  if (storedPriceCents === 0) {
    assertPaidTicketingAllowed(
      { paidTicketingEnabled: org?.paidTicketingEnabled ?? false },
      [data]
    );
  }

  const fields = ticketTypeWriteFields(data);
  await prisma.ticketTypes.update({
    where: { id: ticketTypeId },
    data: fields,
  });
  logPlatformOwnerWrite(actor, scope, 'updateTicketType', {
    eventId,
    ticketTypeId,
  });

  const changes = diffFields(
    { ...owned, priceCents: storedPriceCents },
    loggedValues(fields)
  );
  if (Object.keys(changes).length > 0) {
    await recordOrganizerActivity(options.activity, actor, scope, {
      action: ORGANIZER_EVENTS.ticketTypeUpdated,
      eventId,
      ticketTypeId,
      ticketTypeName: fields.name,
      changes,
    });
  }
}

// `price` is the legacy mirror of `priceCents`; logging both would double every price change.
function loggedValues({
  price: _price,
  ...values
}: ReturnType<typeof ticketTypeWriteFields>) {
  return values;
}
