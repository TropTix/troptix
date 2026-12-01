// Served on its own `@troptix/api/analytics` subpath so client components can
// import it without pulling zod into the bundle — keep this module dependency-free.

/**
 * Checkout funnel events. Client-captured except `order_completed` — server-only,
 * so it fires even when the buyer closes the tab and the webhook fulfills.
 */
export const ANALYTICS_EVENTS = {
  checkoutOpened: 'checkout_opened',
  /** One event for both outcomes: filter on `valid`. */
  checkoutAccessCodeApplied: 'checkout_access_code_applied',
  checkoutTicketsSelected: 'checkout_tickets_selected',
  checkoutReservationCreated: 'checkout_reservation_created',
  /** Every requested quantity came back zero — not fired on a partial grant. */
  checkoutSoldOut: 'checkout_sold_out',
  /** The payment screen opened — not the Pay click, which is `checkoutPayClicked`. */
  checkoutPaymentStarted: 'checkout_payment_started',
  /** Still on "Loading payment…" after the slow threshold. With no `checkoutPaymentFormLoaded` after it, the load hung. */
  checkoutPaymentLoadSlow: 'checkout_payment_load_slow',
  /** One event for both outcomes: filter on `loaded`. `failed_at` is `script`, `session` or `element`. */
  checkoutPaymentFormLoaded: 'checkout_payment_form_loaded',
  checkoutCardDetailsCompleted: 'checkout_card_details_completed',
  checkoutPayClicked: 'checkout_pay_clicked',
  /** Pay still pending after the slow threshold. With no `checkoutConfirmFinished` after it, the confirm hung. */
  checkoutConfirmSlow: 'checkout_confirm_slow',
  /** Filter on `outcome`: `success`, `error` (Stripe answered) or `threw` (Stripe unreachable). */
  checkoutConfirmFinished: 'checkout_confirm_finished',
  checkoutLeftWhilePaying: 'checkout_left_while_paying',
  checkoutCompleted: 'checkout_completed',
  checkoutExpired: 'checkout_expired',
  /** Only the paid-after-sell-out auto-refund (ADR 0018) — not support refunds. */
  checkoutRefunded: 'checkout_refunded',
  /** Paid, but no order arrived within the finalizing wait; the webhook finishes it. */
  checkoutFinalizeTimedOut: 'checkout_finalize_timed_out',
  checkoutAbandoned: 'checkout_abandoned',
  orderCompleted: 'order_completed',
} as const;

/** Sign-in failures our side caused (ADR 0036), not bad or expired codes. */
export const AUTH_EVENTS = {
  signInFailed: 'auth_sign_in_failed',
  /** A Supabase session with no linked "Users" row: the app treats it as signed out. */
  userUnprovisioned: 'auth_user_unprovisioned',
} as const;

export const EMAIL_EVENTS = {
  /** An email we gave up on, or Resend bounced, suppressed or saw marked as spam. */
  failed: 'email_failed',
} as const;

export type AnalyticsEventName =
  (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS];

export interface OrderCompletedProps {
  orderId: string;
  reservationId: string;
  eventId: string;
  orderType: 'FREE' | 'PAID';
  totalCents: number;
  subtotalCents: number;
  feesCents: number;
  ticketCount: number;
  /** Null (analytics blocked) makes the implementation fall back to a server-only id. */
  distinctId: string | null;
  sessionId: string | null;
  /** Which path materialized the order. A webhook share of zero means the endpoint is dead (ADR 0030). */
  fulfilledVia: FulfilledVia;
}

export type FulfilledVia = 'webhook' | 'sync' | 'free';

/**
 * A returned promise is awaited so serverless functions flush before freezing;
 * rejections are swallowed by the caller — a capture can never fail the checkout.
 */
export interface CheckoutAnalytics {
  orderCompleted(props: OrderCompletedProps): void | Promise<void>;
}

/** Organizer writes, captured on the server under the acting user's id. */
export const ORGANIZER_EVENTS = {
  eventCreated: 'organizer_event_created',
  eventUpdated: 'organizer_event_updated',
  eventPublished: 'organizer_event_published',
  eventUnpublished: 'organizer_event_unpublished',
  ticketTypeCreated: 'organizer_ticket_type_created',
  ticketTypeUpdated: 'organizer_ticket_type_updated',
  /** A manual override from the attendee list — not a door scan. */
  ticketCheckInToggled: 'organizer_ticket_check_in_toggled',
  organizationCreated: 'organizer_organization_created',
  organizationUpdated: 'organizer_organization_updated',
  payoutRequested: 'organizer_payout_requested',
  payoutRequestCancelled: 'organizer_payout_request_cancelled',
  payoutTermsAccepted: 'organizer_payout_terms_accepted',
  stripeOnboardingStarted: 'organizer_stripe_onboarding_started',
  /** Back from Stripe's form: filter on `outcome` (`active`, `pending`, `incomplete`). */
  stripeOnboardingReturned: 'organizer_stripe_onboarding_returned',
} as const;

/** A Platform Owner's writes to an Organization's payouts. `organization_id` is the target. */
export const PLATFORM_EVENTS = {
  payoutRequestResolved: 'platform_payout_request_resolved',
  payoutSentViaStripe: 'platform_payout_sent_via_stripe',
  payoutSetupStepSet: 'platform_payout_setup_step_set',
  payoutPolicySet: 'platform_payout_policy_set',
} as const;

export type OrganizerEventName =
  | (typeof ORGANIZER_EVENTS)[keyof typeof ORGANIZER_EVENTS]
  | (typeof PLATFORM_EVENTS)[keyof typeof PLATFORM_EVENTS];

export type FieldChanges = Record<string, { from: unknown; to: unknown }>;

export interface OrganizerActivity {
  action: OrganizerEventName;
  /** Who made the change. Differs from `organizerUserId` only under View-as. */
  actorUserId: string;
  organizerUserId: string;
  organizationId: string | null;
  eventId?: string;
  eventName?: string;
  ticketTypeId?: string;
  ticketTypeName?: string;
  /** Updates: each changed field, before and after. */
  changes?: FieldChanges;
  /** Creates: the values written. */
  values?: Record<string, unknown>;
  /** Flat, action-specific properties in snake_case, such as `payout_request_id`. */
  details?: Record<string, unknown>;
}

/**
 * A returned promise is awaited; rejections are swallowed by the caller — a
 * capture can never fail the write it describes.
 */
export interface OrganizerActivityLog {
  record(activity: OrganizerActivity): void | Promise<void>;
}
