import { after } from 'next/server';
import { PostHog } from 'posthog-node';
import {
  ANALYTICS_EVENTS,
  AUTH_EVENTS,
  EMAIL_EVENTS,
  type CheckoutAnalytics,
  type OrderCompletedProps,
  type OrganizerActivity,
  type OrganizerActivityLog,
} from '@troptix/api/analytics';

async function capture(
  distinctId: string,
  event: string,
  properties: Record<string, unknown>
): Promise<void> {
  const apiKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!apiKey) return;

  const client = new PostHog(apiKey, {
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    flushAt: 1,
    flushInterval: 0,
    requestTimeout: 3000,
  });
  try {
    client.capture({ distinctId, event, properties });
  } finally {
    await client.shutdown().catch(() => {});
  }
}

function captureAnonymous(
  distinctId: string,
  event: string,
  properties: Record<string, unknown>
): Promise<void> {
  return capture(distinctId, event, {
    ...properties,
    $process_person_profile: false,
  });
}

/**
 * Captures after the response, so a save never waits on PostHog. The distinct
 * id is the user id the browser identifies with, so the action lands on that
 * person's timeline.
 */
export function organizerActivityLog(): OrganizerActivityLog {
  return {
    record(activity: OrganizerActivity) {
      after(() =>
        capture(activity.actorUserId, activity.action, {
          actor_user_id: activity.actorUserId,
          organizer_user_id: activity.organizerUserId,
          organization_id: activity.organizationId,
          via_view_as: activity.actorUserId !== activity.organizerUserId,
          event_id: activity.eventId,
          event_name: activity.eventName,
          ticket_type_id: activity.ticketTypeId,
          ticket_type_name: activity.ticketTypeName,
          changed_fields: activity.changes
            ? Object.keys(activity.changes)
            : undefined,
          changes: activity.changes,
          values: activity.values,
          ...activity.details,
        }).catch(() => {})
      );
    },
  };
}

export function captureUnprovisionedAuthUser(
  authUserId: string
): Promise<void> {
  return captureAnonymous(`auth:${authUserId}`, AUTH_EVENTS.userUnprovisioned, {
    auth_user_id: authUserId,
  });
}

export function captureSignInFailed(props: {
  status?: number;
  errorCode?: string;
}): Promise<void> {
  return captureAnonymous('server:auth-callback', AUTH_EVENTS.signInFailed, {
    source: 'callback',
    status: props.status,
    error_code: props.errorCode,
  });
}

export function captureEmailFailed(props: {
  emailId?: string;
  type?: string;
  status: string;
  error?: string | null;
}): Promise<void> {
  return captureAnonymous('server:email', EMAIL_EVENTS.failed, {
    email_id: props.emailId,
    email_type: props.type,
    status: props.status,
    error: props.error,
  });
}

/**
 * Create, flush (`shutdown`), and discard a client per capture — a long-lived
 * client in serverless leaks sockets (same pattern as `featureFlags.ts`).
 */
export function serverAnalytics(): CheckoutAnalytics | undefined {
  const apiKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!apiKey) return undefined;

  return {
    async orderCompleted(props: OrderCompletedProps) {
      const client = new PostHog(apiKey, {
        host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
        flushAt: 1,
        flushInterval: 0,
        requestTimeout: 3000,
      });
      try {
        client.capture({
          // No browser identity (analytics blocked): a server-only id with no
          // person profile still lands the revenue event, no junk person minted.
          distinctId: props.distinctId ?? `server:${props.reservationId}`,
          event: ANALYTICS_EVENTS.orderCompleted,
          properties: {
            ...(props.sessionId ? { $session_id: props.sessionId } : {}),
            ...(props.distinctId ? {} : { $process_person_profile: false }),
            order_id: props.orderId,
            reservation_id: props.reservationId,
            event_id: props.eventId,
            order_type: props.orderType,
            total_cents: props.totalCents,
            subtotal_cents: props.subtotalCents,
            fees_cents: props.feesCents,
            ticket_count: props.ticketCount,
            fulfilled_via: props.fulfilledVia,
            revenue_usd: props.totalCents / 100,
          },
        });
      } finally {
        await client.shutdown().catch(() => {});
      }
    },
  };
}
