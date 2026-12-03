// Server entry — import only from server code. Deliberately not `server-only`:
// that throws outside RSC and breaks Pages-Router routes / Node tooling (ADR 0009).

export {
  reserve,
  createReservation,
  confirm,
  settle,
  completeFree,
  release,
  expire,
  expireHold,
  type ReserveInput,
  type ReserveResult,
  type ReserveItemInput,
  type ReserveGrantedItem,
  type ConfirmInput,
  type ConfirmResult,
  type SettleInput,
  type SettleResult,
} from './services/reservations';

export {
  beginPayment,
  confirmPaid,
  finalizePayment,
  getCheckoutState,
  paymentIntentIdOf,
  sweepExpiredHolds,
  type SweepResult,
} from './services/payments';

export { captureOrderCompleted } from './services/reservations';

export {
  dispatchEmails,
  enqueueDisputeNotice,
  recordDeliveryEvent,
  UNDELIVERED_STATUSES,
  type DeliveryEvent,
  type DispatchResult,
  type EmailSender,
  type SendOutcome,
} from './services/emails';
export { EMAIL_TYPES } from './services/_shared/emails';

export { applyCode } from './services/checkout';
export {
  getEventDetail,
  getEventDetailRaw,
  shapeEventDetail,
  listPublicEvents,
} from './services/events';
export { getDashboard } from './services/organizer-dashboard';
export {
  getEventForEdit,
  getEventName,
  getEventNavSummary,
  listEventAttendees,
  listOrganizerEvents,
} from './services/organizer-events';
export { getEventOverview } from './services/organizer-event-overview';
export {
  listEventOrders,
  getOrderDetail,
  ORDERS_LIST_LIMIT,
} from './services/organizer-orders';
export {
  refundTickets,
  resendLostRefunds,
  settleStripeRefund,
  ticketRefundCents,
} from './services/organizer-refunds';
export { listPlatformRefunds } from './services/platform-refunds';
export { listTicketTypes } from './services/organizer-ticket-types';
export { createEvent, updateEvent } from './services/organizer-event-write';
export { recordOrganizerActivity } from './services/_shared/organizer-activity';
export {
  createTicketType,
  updateTicketType,
} from './services/organizer-ticket-type-write';
export {
  scanTicket,
  toggleTicketCheckIn,
  type ScanTicketResult,
} from './services/organizer-checkin';
export {
  eventsInScope,
  isPlatformOwner,
  organizationInScope,
  resolveOrganizerScope,
  type OrganizerScope,
} from './services/organizer-scope';
export {
  createOrganization,
  ensureOrganizationForUser,
  findActingOrganization,
  getOrganizationBySlug,
  listOwnedOrganizations,
  switchToOrganization,
  updateOrganizationProfile,
} from './services/organizations';
export {
  getPayouts,
  requestPayout,
  cancelPayoutRequest,
} from './services/organizer-payouts';
export { acceptPayoutTerms, currentPayoutTerms } from './services/payout-terms';
export {
  getConnectSetup,
  getConnectStates,
  startStripeOnboarding,
  refreshStripeOnboarding,
  finishStripeOnboardingReturn,
  createStripeDashboardLink,
} from './services/organizer-connect';
export { handleConnectEvent } from './services/connect-webhook';
export {
  listPayoutRequests,
  listPayoutOrganizations,
  resolvePayoutRequest,
  sendPayoutViaStripe,
  reconcileStripePayouts,
  readPlatformPayoutBalance,
  setPayoutSetupStep,
  setPayoutPolicy,
} from './services/platform-payouts';
export { calculateFeesCents, FeeConfig } from './services/_shared/fees';
export { toCents } from './services/_shared/organizerMapping';
export {
  NotFoundError,
  UnauthorizedError,
  ConflictError,
  PaidTicketingNotEnabledError,
  PayoutSetupIncompleteError,
  InvalidPayoutAmountError,
  PayoutRequestPendingError,
  PayoutTermsNotAcceptedError,
  InsufficientPlatformBalanceError,
  StripeAccountRestrictedError,
  RefundExceedsUnpaidEarningsError,
  RefundRejectedError,
} from './services/_shared/errors';

export { appRouter, createCaller } from './trpc/routers';
export type { AppRouter } from './trpc/routers';
export { createContext } from './trpc/context';
export type { Context, Actor } from './trpc/context';
