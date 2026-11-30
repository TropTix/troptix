'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { loadStripe } from '@stripe/stripe-js';
import {
  CheckoutElementsProvider,
  PaymentElement,
  useCheckoutElements,
} from '@stripe/react-stripe-js/checkout';
import { Spinner } from '@/components/ui/spinner';
import { cn, getFormattedCurrency } from '@/lib/utils';
import type { EventDetail } from '@troptix/api';
import { ANALYTICS_EVENTS } from '@troptix/api/analytics';

const stripeKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
const stripePromise = loadStripe(stripeKey ?? '');

const money = (cents: number) => getFormattedCurrency(cents / 100);

type PaymentSummary = {
  items: {
    name: string;
    quantity: number;
    unitPriceCents: number;
    feesCents: number;
  }[];
  subtotalCents: number;
  feesCents: number;
  totalCents: number;
};

export type PaymentAttempt = {
  payClickCount: number;
  submitting: boolean;
  canConfirm: boolean | null;
  lastErrorCode: string | null;
};

export const NO_PAYMENT_ATTEMPT: PaymentAttempt = {
  payClickCount: 0,
  submitting: false,
  canConfirm: null,
  lastErrorCode: null,
};

export function paymentAttemptProps(attempt: PaymentAttempt) {
  return {
    pay_click_count: attempt.payClickCount,
    was_submitting: attempt.submitting,
    can_confirm: attempt.canConfirm,
    last_error_code: attempt.lastErrorCode,
  };
}

type Capture = (
  name: string,
  props?: Record<string, unknown>,
  options?: { transport: 'sendBeacon' }
) => void;

const CONFIRM_SLOW_AFTER_MS = 15_000;

function connectionType(): string | null {
  const connection = (
    navigator as Navigator & { connection?: { effectiveType?: string } }
  ).connection;
  return connection?.effectiveType ?? null;
}

function OrderSummary({
  event,
  summary,
}: {
  event: EventDetail;
  summary: PaymentSummary;
}) {
  const start = new Date(event.startsAt);
  const dateLine = `${start.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })} · ${start.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  })}`;
  return (
    <div className="mb-4 rounded-xl border bg-muted/30 p-4">
      <p className="font-bold leading-tight">{event.name}</p>
      <p className="text-sm text-muted-foreground">{dateLine}</p>
      <div className="mt-3 space-y-1 text-sm">
        {summary.items.map((item, i) => (
          <div key={`${item.name}-${i}`} className="flex justify-between">
            <span>
              {item.quantity} × {item.name}
            </span>
            <span>{money(item.quantity * item.unitPriceCents)}</span>
          </div>
        ))}
        {summary.feesCents > 0 && (
          <div className="flex justify-between text-muted-foreground">
            <span>Service fees</span>
            <span>{money(summary.feesCents)}</span>
          </div>
        )}
        <div className="mt-1 flex justify-between border-t pt-2 font-semibold">
          <span>Total</span>
          <span>{money(summary.totalCents)}</span>
        </div>
      </div>
    </div>
  );
}

// The server holds 2 min past the buyer's countdown (ADR 0018), so a payment
// submitted at zero can still settle and webhook before the hold releases.
const CLIENT_HOLD_BUFFER_MS = 2 * 60_000;

function useCountdown(expiresAt: string): number {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000))
  );
  useEffect(() => {
    const tick = () =>
      setSecondsLeft(
        Math.max(
          0,
          Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000)
        )
      );
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return secondsLeft;
}

function PaymentInner({
  event,
  summary,
  expiresAt,
  reservationId,
  capture,
  onAttemptChange,
  onPaid,
  onExpired,
  onBack,
}: {
  event: EventDetail;
  summary: PaymentSummary;
  expiresAt: string;
  reservationId: string | null;
  capture: Capture;
  onAttemptChange: (patch: Partial<PaymentAttempt>) => void;
  onPaid: () => void;
  onExpired: () => void;
  onBack: () => void;
}) {
  const checkoutState = useCheckoutElements();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const payClickCountRef = useRef(0);
  const confirmStartedAtRef = useRef(0);
  const cardCompletedRef = useRef(false);
  const formLoadCapturedRef = useRef(false);

  function captureFormLoaded(props: Record<string, unknown>) {
    if (formLoadCapturedRef.current) return;
    formLoadCapturedRef.current = true;
    capture(ANALYTICS_EVENTS.checkoutPaymentFormLoaded, {
      reservation_id: reservationId,
      load_ms: Date.now() - openedAt,
      ...props,
    });
  }

  const sessionError =
    checkoutState.type === 'error' ? checkoutState.error.message : null;
  const reportSessionError = useEffectEvent((message: string) =>
    captureFormLoaded({
      loaded: false,
      failed_at: 'session',
      error_message: message,
    })
  );
  useEffect(() => {
    if (sessionError) reportSessionError(sessionError);
  }, [sessionError]);

  const canConfirm =
    checkoutState.type === 'success' ? checkoutState.checkout.canConfirm : null;
  useEffect(() => {
    onAttemptChange({ canConfirm, submitting });
  }, [canConfirm, submitting, onAttemptChange]);

  // A buyer who closes the tab mid-confirm never reaches the confirm-finished
  // capture, so this is the only record that they left while it was pending.
  const reportLeft = useEffectEvent(() =>
    capture(
      ANALYTICS_EVENTS.checkoutLeftWhilePaying,
      {
        reservation_id: reservationId,
        pending_ms: Date.now() - confirmStartedAtRef.current,
      },
      { transport: 'sendBeacon' }
    )
  );
  useEffect(() => {
    if (!submitting) return;
    const onPageHide = () => reportLeft();
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [submitting]);
  const softDeadline = new Date(
    new Date(expiresAt).getTime() - CLIENT_HOLD_BUFFER_MS
  ).toISOString();
  const secondsLeft = useCountdown(softDeadline);
  const expired = secondsLeft <= 0;

  // Never expire while confirm() is in flight — that tears down the UI
  // mid-charge. If the confirm fails, `submitting` clears and this re-runs.
  useEffect(() => {
    if (expired && !submitting) onExpired();
  }, [expired, submitting, onExpired]);

  if (checkoutState.type === 'loading') {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <Spinner className="size-12 text-primary" />
        <p className="text-base">Loading payment…</p>
      </div>
    );
  }
  if (checkoutState.type === 'error') {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-lg font-bold">We couldn&rsquo;t start checkout</p>
        <p className="text-sm text-muted-foreground">
          {checkoutState.error.message}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-2 text-sm font-semibold text-primary"
        >
          Go back
        </button>
      </div>
    );
  }

  const { checkout } = checkoutState;
  const mm = Math.floor(secondsLeft / 60);
  const ss = String(secondsLeft % 60).padStart(2, '0');

  async function pay() {
    setSubmitting(true);
    setError(null);
    payClickCountRef.current += 1;
    confirmStartedAtRef.current = Date.now();
    const startedAt = confirmStartedAtRef.current;
    const attempt = {
      reservation_id: reservationId,
      pay_click_count: payClickCountRef.current,
    };
    onAttemptChange({ payClickCount: payClickCountRef.current });
    capture(ANALYTICS_EVENTS.checkoutPayClicked, {
      ...attempt,
      seconds_left: secondsLeft,
      ms_since_opened: startedAt - openedAt,
    });
    const slow = setTimeout(
      () =>
        capture(ANALYTICS_EVENTS.checkoutConfirmSlow, {
          ...attempt,
          online: navigator.onLine,
          connection_type: connectionType(),
          visibility: document.visibilityState,
        }),
      CONFIRM_SLOW_AFTER_MS
    );
    const finished = (
      outcome: 'success' | 'error' | 'threw',
      props: Record<string, unknown> = {}
    ) => {
      clearTimeout(slow);
      capture(ANALYTICS_EVENTS.checkoutConfirmFinished, {
        ...attempt,
        outcome,
        duration_ms: Date.now() - startedAt,
        ...props,
      });
    };
    // Cards resolve in place. Only a redirect-based method leaves for the
    // Session's return_url (/e/[eventId]?reservation=…), where the resume
    // path runs the same finalize.
    let result: Awaited<ReturnType<typeof checkout.confirm>>;
    try {
      result = await checkout.confirm({ redirect: 'if_required' });
    } catch (err) {
      // Stripe.js rejects (rather than returning an error result) when it
      // can't reach Stripe at all; without this the button says Processing…
      // forever. A payment that actually went through is still fulfilled by
      // the webhook, and a refresh resumes onto it.
      console.error('[Checkout] confirm() threw:', err);
      onAttemptChange({ lastErrorCode: 'threw' });
      finished('threw', {
        error_message: err instanceof Error ? err.message : String(err),
      });
      setError(
        'We could not reach the payment service. Check your connection and try again; if you were charged, your tickets will arrive by email.'
      );
      setSubmitting(false);
      return;
    }
    if (result.type === 'error') {
      const errorCode = result.error.code ?? 'unknown';
      onAttemptChange({ lastErrorCode: errorCode });
      finished('error', {
        error_code: errorCode,
        decline_code:
          result.error.code === 'paymentFailed'
            ? result.error.paymentFailed.declineCode
            : null,
        error_message: result.error.message,
      });
      setError(result.error.message ?? 'Your payment could not be processed.');
      setSubmitting(false);
      return;
    }
    finished('success');
    onPaid();
  }

  return (
    <div className="flex flex-1 flex-col overflow-y-auto px-5 py-4">
      <div className="mb-3 flex items-center justify-between pr-8 text-sm">
        <button
          type="button"
          onClick={onBack}
          className="font-semibold text-muted-foreground"
        >
          Back
        </button>
        <span
          className={cn(
            'tabular-nums transition-colors duration-300',
            secondsLeft <= 60
              ? 'font-semibold text-destructive'
              : 'text-muted-foreground'
          )}
        >
          Held for {mm}:{ss}
        </span>
      </div>

      <OrderSummary event={event} summary={summary} />

      <PaymentElement
        onReady={() => captureFormLoaded({ loaded: true })}
        onLoadError={({ error: loadError }) =>
          captureFormLoaded({
            loaded: false,
            failed_at: 'element',
            error_type: loadError.type,
            error_code: loadError.code ?? null,
            error_message: loadError.message ?? null,
          })
        }
        onChange={(change) => {
          if (!change.complete || cardCompletedRef.current) return;
          cardCompletedRef.current = true;
          capture(ANALYTICS_EVENTS.checkoutCardDetailsCompleted, {
            reservation_id: reservationId,
            ms_since_opened: Date.now() - openedAt,
          });
        }}
      />

      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}

      <button
        type="button"
        onClick={pay}
        disabled={submitting || expired || !checkout.canConfirm}
        className="mt-4 w-full rounded-full bg-primary py-3 text-center font-semibold text-primary-foreground disabled:opacity-50"
      >
        {expired
          ? 'Hold expired'
          : submitting
            ? 'Processing…'
            : `Pay ${money(summary.totalCents)}`}
      </button>
    </div>
  );
}

export default function PaymentStep({
  clientSecret,
  event,
  summary,
  expiresAt,
  reservationId,
  capture,
  onAttemptChange,
  onPaid,
  onExpired,
  onBack,
}: {
  clientSecret: string;
  event: EventDetail;
  summary: PaymentSummary;
  expiresAt: string;
  reservationId: string | null;
  capture: Capture;
  onAttemptChange: (patch: Partial<PaymentAttempt>) => void;
  onPaid: () => void;
  onExpired: () => void;
  onBack: () => void;
}) {
  return (
    <CheckoutElementsProvider stripe={stripePromise} options={{ clientSecret }}>
      <PaymentInner
        event={event}
        summary={summary}
        expiresAt={expiresAt}
        reservationId={reservationId}
        capture={capture}
        onAttemptChange={onAttemptChange}
        onPaid={onPaid}
        onExpired={onExpired}
        onBack={onBack}
      />
    </CheckoutElementsProvider>
  );
}
