import { z } from 'zod';
import { refundStatusSchema, viewAsInputSchema } from './organizer';

export const refundTicketsInputSchema = viewAsInputSchema.extend({
  eventId: z.string().min(1),
  orderId: z.string().min(1),
  ticketIds: z.array(z.string().min(1)).min(1).max(100),
  refundFee: z.boolean(),
  reason: z.string().trim().max(500).optional(),
});
export type RefundTicketsInput = z.infer<typeof refundTicketsInputSchema>;

export const refundTicketsResultSchema = z.object({
  refundId: z.string(),
  status: refundStatusSchema,
  amountCents: z.number().int(),
});
export type RefundTicketsResult = z.infer<typeof refundTicketsResultSchema>;

export const platformRefundFilterSchema = z.enum(['all', 'PENDING', 'FAILED']);
export type PlatformRefundFilter = z.infer<typeof platformRefundFilterSchema>;

export const platformRefundRowSchema = z.object({
  id: z.string(),
  createdAt: z.string().datetime(),
  status: refundStatusSchema,
  amountCents: z.number().int(),
  feeRefunded: z.boolean(),
  reason: z.string().nullable(),
  organizationName: z.string(),
  /** The View-as target for opening the order. */
  ownerUserId: z.string(),
  eventId: z.string(),
  eventName: z.string(),
  orderId: z.string(),
  tickets: z.array(z.object({ name: z.string(), quantity: z.number().int() })),
  issuedBy: z.string(),
  /** Issued by a Platform Owner on an Organization they do not own: through View-as. */
  issuedByPlatformOwner: z.boolean(),
});
export type PlatformRefundRow = z.infer<typeof platformRefundRowSchema>;

export const platformRefundsSchema = z.object({
  rows: z.array(platformRefundRowSchema),
  last30Days: z.object({
    count: z.number().int(),
    amountCents: z.number().int(),
    organizationCount: z.number().int(),
  }),
});
export type PlatformRefunds = z.infer<typeof platformRefundsSchema>;
