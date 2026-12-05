import { z } from 'zod';
import { eventPageThemeSchema, flyerPaletteSchema } from '@troptix/api';
import { ticketTypeSchema } from './ticketSchema';

export const eventFormSchema = z
  .object({
    eventName: z.string().min(3, {
      message: 'Event name must be at least 3 characters.',
    }),
    // Max matches the DB column (VarChar(4000)) so the limit surfaces here,
    // not as a generic write error.
    description: z
      .string()
      .min(1, { message: 'Description is required.' })
      .max(4000, { message: 'Description must be 4000 characters or fewer.' }),
    startsAt: z.date({
      required_error: 'Start date is required.',
      invalid_type_error: 'Start date must be a valid date.',
    }),
    endsAt: z.date({
      required_error: 'End date is required.',
      invalid_type_error: 'End date must be a valid date.',
    }),
    timeZone: z.string().min(1, { message: 'Time zone is required.' }),
    venue: z.string().min(1, { message: 'Venue is required.' }),
    address: z.string().min(5, {
      message: 'Street address details are required (min 5 chars).',
    }),
    country: z.string().optional(),
    countryCode: z.string().optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    tickets: z.array(ticketTypeSchema).optional(),
    // A Supabase Storage object PATH, not a URL (ADR 0016) — `.url()` would
    // reject it. '' means "no image"; render via eventFlyerUrl().
    imageUrl: z.string().nullable().optional(),
    pageTheme: eventPageThemeSchema.optional(),
    flyerPalette: flyerPaletteSchema.nullable().optional(),
    isPrivate: z.boolean(),
    hidePrice: z.boolean(),
  })
  // Strictly after — must match the service's createEventInputSchema, or input
  // that passes here dies deeper in the stack with a generic error.
  .refine((data) => data.endsAt > data.startsAt, {
    message: 'Event must end after it starts.',
    path: ['endsAt'],
  });

export type EventFormValues = z.infer<typeof eventFormSchema>;
