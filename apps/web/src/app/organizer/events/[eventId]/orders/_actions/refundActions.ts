'use server';

import { revalidatePath } from 'next/cache';
import prisma from '@/server/prisma';
import { getServerUser } from '@/server/authUser';
import { userToActor } from '@/server/actor';
import { stripe } from '@/server/lib/stripe';
import { isFlagEnabled } from '@/server/lib/featureFlags';
import { formatCents } from '@/lib/dateUtils';
import {
  FeatureFlag,
  refundTicketsInputSchema,
  type RefundTicketsInput,
} from '@troptix/api';
import {
  refundTickets as refundTicketsService,
  ConflictError,
  NotFoundError,
  RefundExceedsUnpaidEarningsError,
  RefundRejectedError,
  UnauthorizedError,
} from '@troptix/api/server';

type ActionResult =
  | { success: true; pending: boolean }
  | { success: false; error: string };

export async function refundTickets(
  input: RefundTicketsInput
): Promise<ActionResult> {
  const parsed = refundTicketsInputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Pick at least one ticket to refund.' };
  }

  const user = await getServerUser();
  if (!user) {
    return { success: false, error: 'Authentication required.' };
  }
  if (
    !(await isFlagEnabled(FeatureFlag.REFUNDS, {
      id: user.uid,
      email: user.email,
    }))
  ) {
    return { success: false, error: 'Refunds are not available yet.' };
  }

  const { eventId, orderId } = parsed.data;
  try {
    const { status } = await refundTicketsService(
      prisma,
      stripe,
      userToActor(user),
      parsed.data
    );
    return { success: true, pending: status === 'PENDING' };
  } catch (error) {
    return failure(error);
  } finally {
    revalidatePath(`/organizer/events/${eventId}/orders`);
    revalidatePath(`/organizer/events/${eventId}/orders/${orderId}`);
  }
}

function failure(error: unknown): ActionResult {
  if (error instanceof RefundExceedsUnpaidEarningsError) {
    return {
      success: false,
      error: `You have ${formatCents(error.unpaidCents)} in unpaid earnings, and this refund is ${formatCents(error.amountCents)}. Contact TropTix support and we'll handle it.`,
    };
  }
  if (error instanceof RefundRejectedError) {
    return {
      success: false,
      error: `Stripe could not refund this payment: ${error.message}`,
    };
  }
  if (error instanceof ConflictError || error instanceof NotFoundError) {
    return { success: false, error: error.message };
  }
  if (error instanceof UnauthorizedError) {
    return { success: false, error: 'You can’t refund this order.' };
  }
  console.error('[Refunds] refundTickets failed', error);
  return {
    success: false,
    error:
      'Something went wrong. Check the order before trying again — the refund may still go through.',
  };
}
