'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import prisma from '@/server/prisma';
import { revalidateEventPublicPages } from '@/server/revalidateEventPages';
import { eventFormSchema, EventFormValues } from '@/lib/schemas/eventSchema';
import { getServerUser } from '@/server/authUser';
import { userToActor } from '@/server/actor';
import { organizerActivityLog } from '@/server/lib/analytics';
import { ZodError } from 'zod';
import {
  createEvent as createEventService,
  updateEvent as updateEventService,
  toCents,
  ConflictError,
  NotFoundError,
  PaidTicketingNotEnabledError,
  UnauthorizedError,
} from '@troptix/api/server';

interface ActionResult {
  success: boolean;
  eventId?: string;
  error?: string;
}

export async function createEvent(
  formData: EventFormValues
): Promise<ActionResult> {
  const validationResult = eventFormSchema.safeParse(formData);
  if (!validationResult.success) {
    const firstError = validationResult.error.errors[0]?.message;
    return {
      success: false,
      error: firstError || 'Invalid event data provided.',
    };
  }
  const data = validationResult.data;

  const user = await getServerUser();
  if (!user) {
    redirect('/auth/signin');
  }

  try {
    const { eventId } = await createEventService(
      prisma,
      userToActor(user),
      {
        ...toEventFields(data),
        ticketTypes: (data.tickets ?? []).map((ticket) => ({
          name: ticket.name,
          description: ticket.description,
          priceCents: toCents(ticket.price),
          capacity: ticket.capacity,
          maxPurchasePerUser: ticket.maxPurchasePerUser,
          saleStartsAt: ticket.saleStartsAt,
          saleEndsAt: ticket.saleEndsAt,
          ticketingFees: ticket.ticketingFees,
        })),
      },
      { activity: organizerActivityLog() }
    );

    revalidatePath('/organizer/events');
    return { success: true, eventId };
  } catch (error) {
    return failure(error, 'Failed to create event. Please try again.');
  }
}

export async function updateEvent(
  eventId: string,
  formData: EventFormValues
): Promise<ActionResult> {
  const validationResult = eventFormSchema.safeParse({
    ...formData,
    tickets: [],
  });
  if (!validationResult.success) {
    const firstError = validationResult.error.errors[0]?.message;
    return {
      success: false,
      error: firstError || 'Invalid event data provided for update.',
    };
  }
  const data = validationResult.data;

  const user = await getServerUser();
  if (!user) {
    return { success: false, error: 'Authentication required.' };
  }

  try {
    // Event fields only — ticket-type editing is Screen E's seam (#465).
    const { organizationSlug } = await updateEventService(
      prisma,
      userToActor(user),
      eventId,
      toEventFields(data),
      { activity: organizerActivityLog() }
    );

    revalidatePath('/organizer/events');
    revalidatePath(`/organizer/events/${eventId}`);
    revalidateEventPublicPages(eventId, organizationSlug);

    return { success: true, eventId };
  } catch (error) {
    return failure(error, 'Failed to update event. Please try again.');
  }
}

function toEventFields(data: EventFormValues) {
  return {
    name: data.eventName,
    description: data.description,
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
    flyerPalette: data.flyerPalette,
    isPrivate: data.isPrivate,
    hidePrice: data.hidePrice,
  };
}

function failure(error: unknown, fallback: string): ActionResult {
  if (error instanceof PaidTicketingNotEnabledError) {
    return {
      success: false,
      error:
        'Paid tickets need approval — contact us to enable them, or make this ticket free.',
    };
  }
  if (error instanceof ConflictError) {
    return { success: false, error: error.message };
  }
  if (error instanceof NotFoundError) {
    return { success: false, error: 'Event not found or unauthorized.' };
  }
  if (error instanceof UnauthorizedError) {
    return { success: false, error: 'Authentication required.' };
  }
  if (error instanceof ZodError) {
    return {
      success: false,
      error: error.errors[0]?.message || 'Invalid event data provided.',
    };
  }
  console.error('Event write failed:', error);
  return { success: false, error: fallback };
}
