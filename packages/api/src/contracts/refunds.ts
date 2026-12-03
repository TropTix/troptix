import { z } from 'zod';
import { viewAsInputSchema } from './organizer';

export const refundStatusSchema = z.enum(['PENDING', 'SUCCEEDED', 'FAILED']);
export type RefundStatusDto = z.infer<typeof refundStatusSchema>;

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
