'use client';

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { usePostHog } from 'posthog-js/react';
import { AnimatePresence, motion } from 'motion/react';
import { ANALYTICS_EVENTS } from '@troptix/api/analytics';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import { useAuth } from '@/components/AuthProvider';
import { themeStyle } from '@/lib/flyerTheme';
import { trpc } from '@/lib/trpc';
import type {
  BeginPaymentResponse,
  CheckoutState,
  EventDetail,
  EventTicket,
  ReservationContact,
} from '@troptix/api';
import SelectStep from './SelectStep';
import type { ApplyCodeOutcome, FailedCode } from './AccessCodeField';
import ContactStep from './ContactStep';
import PaymentStep, {
  NO_PAYMENT_ATTEMPT,
  paymentAttemptProps,
  type PaymentAttempt,
} from './PaymentStep';
import SuccessTicket from './SuccessTicket';
import {
  FINALIZE_GIVE_UP_AFTER_MS,
  FINALIZE_SLOW_AFTER_MS,
  nextFinalizeDelay,
} from './finalizeWait';

type Step =
  | 'select'
  | 'contact'
  | 'payment'
  | 'finalizing'
  | 'pending'
  | 'success'
  | 'expired'
  | 'refunded';

// Forward is a higher number; the terminals all count as forward from payment.
const STEP_ORDER: Record<Step, number> = {
  select: 0,
  contact: 1,
  payment: 2,
  finalizing: 3,
  pending: 3,
  expired: 3,
  refunded: 3,
  success: 4,
};

const STEP_MOTION = {
  enter: (dir: number) => ({ x: dir * 8, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (dir: number) => ({ x: -dir * 8, opacity: 0 }),
};

const STEP_TITLE: Record<Step, string> = {
  select: 'Choose tickets',
  contact: 'Your details',
  payment: 'Payment',
  finalizing: 'Finalizing',
  pending: 'Still confirming',
  success: "You're going",
  expired: 'Hold expired',
  refunded: 'Payment refunded',
};

type SuccessData = {
  orderId: string;
  tickets: { id: string; ticketTypeName: string | null }[];
};

function trpcCode(err: unknown): string | undefined {
  return (err as { data?: { code?: string } })?.data?.code;
}

function setReservationParam(reservationId: string | null) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (reservationId) url.searchParams.set('reservation', reservationId);
  else url.searchParams.delete('reservation');
  window.history.replaceState(null, '', url.toString());
}

export default function CheckoutSheet({
  open,
  onOpenChange,
  event,
  resumeReservationId,
  linkCode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  event: EventDetail;
  resumeReservationId?: string | null;
  /** `?code=` from a shared link, applied once when the sheet first opens (#604). */
  linkCode?: string | null;
}) {
  const { user } = useAuth();
  const posthog = usePostHog();
  const [step, setStep] = useState<Step>('select');
  const [shownStep, setShownStep] = useState<Step>('select');
  const [stepDir, setStepDir] = useState(1);
  if (step !== shownStep) {
    setStepDir(STEP_ORDER[step] >= STEP_ORDER[shownStep] ? 1 : -1);
    setShownStep(step);
  }
  const [selection, setSelection] = useState<Record<string, number>>({});
  // One code per checkout; it outlives close/reset so a reopened sheet still
  // shows what the buyer unlocked (ADR 0035).
  const [unlock, setUnlock] = useState<{
    code: string;
    tickets: EventTicket[];
  } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [reservationId, setReservationId] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  // Authoritative order summary from the server (beginPayment). The selection-
  // derived total/items are gone on a resumed load, so the Payment step uses this.
  const [paymentSummary, setPaymentSummary] = useState<{
    items: {
      name: string;
      quantity: number;
      unitPriceCents: number;
      feesCents: number;
    }[];
    subtotalCents: number;
    feesCents: number;
    totalCents: number;
  } | null>(null);
  const [successData, setSuccessData] = useState<SuccessData | null>(null);
  const [slowFinalize, setSlowFinalize] = useState(false);
  const reopenInFlightRef = useRef(false);
  const paymentAttemptRef = useRef<PaymentAttempt>(NO_PAYMENT_ATTEMPT);
  const notePaymentAttempt = useCallback((patch: Partial<PaymentAttempt>) => {
    paymentAttemptRef.current = { ...paymentAttemptRef.current, ...patch };
  }, []);

  // The browser's PostHog identity, sent with the hold so the server-side
  // conversion capture joins this person/session (see contracts/analytics.ts).
  function analyticsIds() {
    try {
      const distinctId = posthog.get_distinct_id();
      const sessionId = posthog.get_session_id();
      return {
        ...(distinctId ? { distinctId } : {}),
        ...(sessionId ? { sessionId } : {}),
      };
    } catch {
      return undefined;
    }
  }

  const capture = useCallback(
    (
      name: string,
      props?: Record<string, unknown>,
      options?: { transport: 'sendBeacon' }
    ) => {
      // Captures run inside pay(); one that threw would strand the payment.
      try {
        posthog.capture(name, { event_id: event.id, ...props }, options);
      } catch (err) {
        console.error('[Checkout] capture failed:', err);
      }
    },
    [posthog, event.id]
  );

  // `resumed` is always an explicit boolean: an absent key doesn't match
  // `resumed = false` filters in PostHog.
  const openPayment = useCallback(
    (
      payment: BeginPaymentResponse,
      forReservationId: string,
      resumed: boolean
    ) => {
      paymentAttemptRef.current = NO_PAYMENT_ATTEMPT;
      setClientSecret(payment.clientSecret);
      setExpiresAt(payment.expiresAt);
      setPaymentSummary({
        items: payment.items,
        subtotalCents: payment.subtotalCents,
        feesCents: payment.feesCents,
        totalCents: payment.totalCents,
      });
      capture(ANALYTICS_EVENTS.checkoutPaymentStarted, {
        reservation_id: forReservationId,
        total_cents: payment.totalCents,
        resumed,
      });
      setStep('payment');
    },
    [capture]
  );

  // The success URL keeps ?reservation=, so the paid path replays on every
  // reload — capture the order once, mirroring the server's alreadyProcessed gate.
  const finishCheckout = useCallback(
    (order: SuccessData, orderType: 'FREE' | 'PAID') => {
      setSuccessData(order);
      const dedupeKey = `tt_checkout_completed_${order.orderId}`;
      let alreadyCaptured = false;
      try {
        alreadyCaptured = !!localStorage.getItem(dedupeKey);
        localStorage.setItem(dedupeKey, '1');
      } catch {
        // Storage unavailable (private mode) — fall back to capturing.
      }
      if (!alreadyCaptured) {
        capture(ANALYTICS_EVENTS.checkoutCompleted, {
          order_id: order.orderId,
          order_type: orderType,
          ticket_count: order.tickets.length,
        });
      }
      setStep('success');
    },
    [capture]
  );

  const applyCode = trpc.checkout.applyCode.useMutation();
  const createReservation = trpc.checkout.createReservation.useMutation();
  const completeFree = trpc.checkout.completeFree.useMutation();
  const beginPayment = trpc.checkout.beginPayment.useMutation();
  const finalizePayment = trpc.checkout.finalizePayment.useMutation();
  const releaseReservation = trpc.checkout.release.useMutation();

  const polling =
    step === 'finalizing' && !!reservationId && !finalizePayment.isPending;
  // Errors are not terminal here: the webhook may still land, so the interval
  // keeps checking (no react-query retries — the backoff is the retry).
  const stateQuery = trpc.checkout.getCheckoutState.useQuery(
    { reservationId: reservationId ?? '' },
    {
      enabled: polling,
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchInterval: (query) =>
        polling
          ? nextFinalizeDelay(
              query.state.dataUpdateCount + query.state.errorUpdateCount
            )
          : false,
    }
  );

  // Consume-once, not the live searchParam: the payment step writes ?reservation=
  // via replaceState, and Next's echo of it would bounce payment → finalizing → payment.
  const resumeTargetRef = useRef(resumeReservationId ?? null);
  const resumeFinalize = useEffectEvent((id: string) => finalize(id, true));
  useEffect(() => {
    if (!open || !resumeTargetRef.current) return;
    const id = resumeTargetRef.current;
    resumeTargetRef.current = null;
    void resumeFinalize(id);
  }, [open]);

  const linkCodeRef = useRef(linkCode ?? null);
  const [failedLinkCode, setFailedLinkCode] = useState<FailedCode | null>(null);
  const applyLinkCode = useEffectEvent((code: string) =>
    handleApplyCode(code, 'link')
  );
  useEffect(() => {
    if (!open || !linkCodeRef.current) return;
    const code = linkCodeRef.current;
    linkCodeRef.current = null;
    void applyLinkCode(code).then((outcome) => {
      if (outcome !== 'unlocked') setFailedLinkCode({ code, outcome });
    });
  }, [open]);

  function applyCheckoutState(
    state: CheckoutState,
    forReservationId: string,
    resumed: boolean
  ) {
    if (state.kind === 'order') {
      finishCheckout(
        { orderId: state.orderId, tickets: state.tickets },
        'PAID'
      );
    } else if (state.kind === 'refunded') {
      setStep('refunded');
    } else if (state.kind === 'expired') {
      setStep('expired');
    } else if (state.kind === 'held' && !reopenInFlightRef.current) {
      // An unpaid hold — reopen payment instead of spinning; beginPayment
      // reuses the still-open Session and is the authority on the deadline.
      reopenInFlightRef.current = true;
      beginPayment
        .mutateAsync({ reservationId: forReservationId })
        .then((payment) => openPayment(payment, forReservationId, resumed))
        .catch((err: unknown) => {
          const code = trpcCode(err);
          if (code === 'CONFLICT') {
            // The Session completed between the row read and the reopen —
            // it's paid, so finalize it rather than expire the hold.
            reopenInFlightRef.current = false;
            void finalize(forReservationId, resumed);
            return;
          }
          if (code === 'PRECONDITION_FAILED') {
            setStep('expired');
            return;
          }
          // Anything else (Stripe down, network): keep waiting for the webhook.
          reopenInFlightRef.current = false;
        });
    }
  }

  // Stripe's landing-page recipe (ADR 0030): one server-side fulfil attempt
  // while the buyer is here. If it can't conclude, the poll waits for the webhook.
  async function finalize(forReservationId: string, resumed: boolean) {
    setReservationId(forReservationId);
    setStep('finalizing');
    try {
      const state = await finalizePayment.mutateAsync({
        reservationId: forReservationId,
      });
      applyCheckoutState(state, forReservationId, resumed);
    } catch (err) {
      if (trpcCode(err) === 'NOT_FOUND') {
        expiredReasonRef.current = 'reservation_not_found';
        setStep('expired');
      }
      // Otherwise stay on finalizing; the webhook still fulfils and the poll will see it.
    }
  }

  const applyPolledState = useEffectEvent(
    (state: CheckoutState, forReservationId: string) =>
      applyCheckoutState(state, forReservationId, true)
  );
  /* oxlint-disable react/set-state-in-effect -- the step follows the polled server state, an external system */
  useEffect(() => {
    if (step !== 'finalizing' || !reservationId) return;
    if (trpcCode(stateQuery.error) === 'NOT_FOUND') {
      expiredReasonRef.current = 'reservation_not_found';
      setStep('expired');
      return;
    }
    if (stateQuery.data) applyPolledState(stateQuery.data, reservationId);
  }, [step, stateQuery.data, stateQuery.error, reservationId]);
  /* oxlint-enable react/set-state-in-effect */

  // Expired/refunded are set from several places — capture on the step
  // transition so every path counts once.
  const capturedStepRef = useRef<Step | null>(null);
  const expiredReasonRef = useRef<'hold_expired' | 'reservation_not_found'>(
    'hold_expired'
  );
  useEffect(() => {
    if (capturedStepRef.current === step) return;
    capturedStepRef.current = step;
    if (step === 'expired') {
      capture(ANALYTICS_EVENTS.checkoutExpired, {
        reason: expiredReasonRef.current,
        ...paymentAttemptProps(paymentAttemptRef.current),
      });
    }
    if (step === 'refunded') capture(ANALYTICS_EVENTS.checkoutRefunded);
    if (step === 'pending') capture(ANALYTICS_EVENTS.checkoutFinalizeTimedOut);
  }, [step, capture]);

  useEffect(() => {
    if (step !== 'finalizing') return;
    const slow = setTimeout(
      () => setSlowFinalize(true),
      FINALIZE_SLOW_AFTER_MS
    );
    const giveUp = setTimeout(
      () => setStep('pending'),
      FINALIZE_GIVE_UP_AFTER_MS
    );
    return () => {
      clearTimeout(slow);
      clearTimeout(giveUp);
      setSlowFinalize(false);
    };
  }, [step]);

  function resetState() {
    setStep('select');
    setSelection({});
    setFailedLinkCode(null);
    setLocalError(null);
    setReservationId(null);
    setClientSecret(null);
    setExpiresAt(null);
    setPaymentSummary(null);
    setSuccessData(null);
    setSlowFinalize(false);
    reopenInFlightRef.current = false;
    expiredReasonRef.current = 'hold_expired';
    createReservation.reset();
    completeFree.reset();
    beginPayment.reset();
    finalizePayment.reset();
  }

  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    if (!next) {
      if (step === 'select' || step === 'contact' || step === 'payment') {
        capture(ANALYTICS_EVENTS.checkoutAbandoned, {
          checkout_step: step,
          ...(step === 'payment'
            ? {
                ...paymentAttemptProps(paymentAttemptRef.current),
                was_submitting: paymentAttemptRef.current.submitting,
              }
            : {}),
        });
      }
      setReservationParam(null);
    }
  }

  function adjust(id: string, delta: number, max: number) {
    setSelection((prev) => {
      const q = Math.max(0, Math.min(max, (prev[id] ?? 0) + delta));
      const next = { ...prev, [id]: q };
      if (q === 0) delete next[id];
      return next;
    });
  }

  async function handleApplyCode(
    code: string,
    source: 'typed' | 'link' = 'typed'
  ): Promise<ApplyCodeOutcome> {
    let res: Awaited<ReturnType<typeof applyCode.mutateAsync>>;
    try {
      res = await applyCode.mutateAsync({ eventId: event.id, code });
    } catch {
      return 'failed';
    }
    if (res.type === 'invalid') {
      capture(ANALYTICS_EVENTS.checkoutAccessCodeApplied, {
        valid: false,
        unlocked_count: 0,
        source,
      });
      return 'invalid';
    }
    capture(ANALYTICS_EVENTS.checkoutAccessCodeApplied, {
      valid: true,
      unlocked_count: res.tickets.length,
      source,
    });
    setFailedLinkCode(null);
    setUnlock({ code: code.trim().toUpperCase(), tickets: res.tickets });
    return 'unlocked';
  }

  // The field only offers the form while no code is active, so swapping codes
  // is always clear-then-apply; this is the one place unlocked quantities drop.
  function clearCode() {
    if (!unlock) return;
    const unlocked = unlock.tickets.map((t) => t.id);
    setSelection((prev) => {
      const next = { ...prev };
      for (const id of unlocked) delete next[id];
      return next;
    });
    setUnlock(null);
  }

  const unlockedIds = new Set(unlock?.tickets.map((t) => t.id) ?? []);
  const tickets = unlock
    ? [
        ...unlock.tickets,
        ...event.tickets.filter((t) => !unlockedIds.has(t.id)),
      ]
    : event.tickets;
  const chosen = tickets.filter((t) => (selection[t.id] ?? 0) > 0);
  const qty = chosen.reduce((sum, t) => sum + selection[t.id], 0);
  const feesCents = chosen.reduce(
    (sum, t) => sum + selection[t.id] * t.feesCents,
    0
  );
  const totalCents = chosen.reduce(
    (sum, t) => sum + selection[t.id] * (t.priceCents + t.feesCents),
    0
  );
  const isFree = totalCents === 0;

  async function handleContact(contact: ReservationContact) {
    setLocalError(null);
    let heldReservationId: string | undefined;
    try {
      const reservation = await createReservation.mutateAsync({
        eventId: event.id,
        items: chosen.map((t) => ({
          ticketTypeId: t.id,
          quantity: selection[t.id],
        })),
        ...(unlock ? { accessCode: unlock.code } : {}),
        contact,
        analytics: analyticsIds(),
      });
      heldReservationId = reservation.reservationId;
      if (reservation.items.every((g) => g.granted === 0)) {
        capture(ANALYTICS_EVENTS.checkoutSoldOut, { ticket_count: qty });
        setLocalError('Sorry — these tickets just sold out.');
        if (heldReservationId) {
          releaseReservation.mutate({ reservationId: heldReservationId });
        }
        return;
      }
      capture(ANALYTICS_EVENTS.checkoutReservationCreated, {
        reservation_id: reservation.reservationId,
        ticket_count: reservation.items.reduce((sum, g) => sum + g.granted, 0),
        total_cents: reservation.totalCents,
        was_adjusted: reservation.wasAdjusted,
        is_free: isFree,
      });

      if (isFree) {
        const order = await completeFree.mutateAsync({
          reservationId: reservation.reservationId,
        });
        finishCheckout(
          { orderId: order.orderId, tickets: order.tickets },
          'FREE'
        );
        return;
      }

      setReservationId(reservation.reservationId);
      setReservationParam(reservation.reservationId);
      const payment = await beginPayment.mutateAsync({
        reservationId: reservation.reservationId,
      });
      openPayment(payment, reservation.reservationId, false);
    } catch {
      // Errors surface via the mutation error banners below. Hand back the hold
      // if we took one but never reached payment (no-op if it converted).
      if (heldReservationId && step !== 'payment') {
        releaseReservation.mutate({ reservationId: heldReservationId });
        setReservationParam(null);
      }
    }
  }

  function startOver() {
    setReservationParam(null);
    resetState();
  }

  // Re-entering Contact would re-run createReservation — a duplicate hold, or an
  // empty-items error on a resumed load — so release the hold and restart at select.
  function backFromPayment() {
    if (reservationId) releaseReservation.mutate({ reservationId });
    startOver();
  }

  const submitError =
    localError ??
    createReservation.error?.message ??
    completeFree.error?.message ??
    beginPayment.error?.message ??
    null;
  const submitting =
    createReservation.isPending ||
    completeFree.isPending ||
    beginPayment.isPending;

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="bottom"
        style={themeStyle(event.pageTheme, event.flyerPalette)}
        className="flex h-dvh w-full flex-col gap-0 border-0 p-0 text-foreground outline-hidden sm:inset-0 sm:m-auto sm:h-[85vh] sm:max-w-md sm:overflow-hidden sm:rounded-2xl sm:border sm:border-border"
        onInteractOutside={(e) => e.preventDefault()}
        // Focusing the first field would open the phone keyboard over the tickets.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        onAnimationEnd={(e) => {
          if (
            e.target === e.currentTarget &&
            e.currentTarget.dataset.state === 'closed'
          ) {
            resetState();
          }
        }}
      >
        <SheetTitle className="sr-only">{STEP_TITLE[step]}</SheetTitle>
        {step === 'success' && successData ? (
          <SuccessTicket
            event={event}
            orderId={successData.orderId}
            tickets={successData.tickets}
          />
        ) : (
          <div className="relative mx-auto flex w-full max-w-md flex-1 flex-col overflow-hidden">
            <AnimatePresence initial={false} mode="popLayout" custom={stepDir}>
              <motion.div
                key={step}
                custom={stepDir}
                variants={STEP_MOTION}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                className="flex min-h-0 flex-1 flex-col"
              >
                {step === 'select' && (
                  <SelectStep
                    tickets={tickets}
                    selection={selection}
                    unlockedIds={unlockedIds}
                    activeCode={unlock?.code ?? null}
                    onApplyCode={handleApplyCode}
                    onClearCode={clearCode}
                    failedLinkCode={failedLinkCode}
                    onAdjust={adjust}
                    qty={qty}
                    totalCents={totalCents}
                    feesCents={feesCents}
                    eventName={event.name}
                    onContinue={() => {
                      capture(ANALYTICS_EVENTS.checkoutTicketsSelected, {
                        ticket_count: qty,
                        total_cents: totalCents,
                        fees_cents: feesCents,
                        is_free: isFree,
                      });
                      setStep('contact');
                    }}
                  />
                )}
                {step === 'contact' && (
                  <ContactStep
                    defaultValues={{
                      firstName: user?.firstName ?? '',
                      lastName: user?.lastName ?? '',
                      email: user?.email ?? '',
                    }}
                    isFree={isFree}
                    submitting={submitting}
                    error={submitError}
                    eventName={event.name}
                    onBack={() => setStep('select')}
                    onSubmit={handleContact}
                  />
                )}
                {step === 'payment' &&
                  clientSecret &&
                  expiresAt &&
                  paymentSummary && (
                    <PaymentStep
                      clientSecret={clientSecret}
                      event={event}
                      summary={paymentSummary}
                      expiresAt={expiresAt}
                      reservationId={reservationId}
                      capture={capture}
                      onAttemptChange={notePaymentAttempt}
                      onPaid={() => {
                        if (reservationId) void finalize(reservationId, false);
                      }}
                      onExpired={() => setStep('expired')}
                      onBack={backFromPayment}
                    />
                  )}
                {step === 'finalizing' && (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
                    <Spinner className="size-12 text-primary" />
                    <p className="text-base">Finalizing your tickets…</p>
                    {slowFinalize && (
                      <p className="text-sm text-muted-foreground">
                        This is taking longer than expected — your tickets will
                        arrive by email shortly.
                      </p>
                    )}
                  </div>
                )}
                {step === 'pending' && (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center">
                    <p className="text-lg font-bold">
                      Still confirming your order
                    </p>
                    <p className="text-sm text-muted-foreground">
                      If your payment went through, your tickets will arrive by
                      email shortly. If it didn&rsquo;t, you weren&rsquo;t
                      charged and you can start over.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleOpenChange(false)}
                      className="mt-3 text-sm font-semibold text-primary"
                    >
                      Close
                    </button>
                  </div>
                )}
                {step === 'expired' && (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center">
                    <p className="text-lg font-bold">Your hold expired</p>
                    <p className="text-sm text-muted-foreground">
                      We couldn&rsquo;t keep your tickets reserved. Start over
                      to try again.
                    </p>
                    <button
                      type="button"
                      onClick={startOver}
                      className="mt-3 rounded-full bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground"
                    >
                      Start over
                    </button>
                  </div>
                )}
                {step === 'refunded' && (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center">
                    <p className="text-lg font-bold">Payment refunded</p>
                    <p className="text-sm text-muted-foreground">
                      These tickets sold out while your payment was processing,
                      so we refunded you in full. It may take a few days to
                      appear on your statement.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleOpenChange(false)}
                      className="mt-3 text-sm font-semibold text-primary"
                    >
                      Close
                    </button>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
