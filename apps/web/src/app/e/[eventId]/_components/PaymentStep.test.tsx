import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { EventDetail } from '@troptix/api';

const mockLoadStripe = jest.fn();
const mockConfirm = jest.fn();
let mockCheckoutState: unknown;

jest.mock('@stripe/stripe-js', () => ({
  loadStripe: () => mockLoadStripe(),
}));
jest.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }: { children: ReactNode }) => children,
  useCheckoutElements: () => mockCheckoutState,
  PaymentElement: ({
    onReady,
    onChange,
  }: {
    onReady: () => void;
    onChange: (change: { complete: boolean }) => void;
  }) => (
    <div>
      <button type="button" onClick={() => onReady()}>
        form ready
      </button>
      <button type="button" onClick={() => onChange({ complete: true })}>
        card complete
      </button>
    </div>
  ),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LOADING = { type: 'loading' };
const READY = {
  type: 'success',
  checkout: { canConfirm: true, confirm: () => mockConfirm() },
};

const capture = jest.fn();
const onPaid = jest.fn();
let PaymentStep: typeof import('./PaymentStep').default;
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  mockLoadStripe.mockResolvedValue({});
  PaymentStep = (await import('./PaymentStep')).default;
});

beforeEach(() => {
  mockLoadStripe.mockReset().mockResolvedValue({});
  mockConfirm.mockReset();
  capture.mockReset();
  onPaid.mockReset();
  mockCheckoutState = READY;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

async function render() {
  await act(async () =>
    root.render(
      <PaymentStep
        clientSecret="cs_test"
        event={
          {
            name: 'Test event',
            startsAt: '2027-01-16T12:30:00.000Z',
          } as EventDetail
        }
        summary={{
          items: [
            {
              name: 'General',
              quantity: 1,
              unitPriceCents: 2500,
              feesCents: 250,
            },
          ],
          subtotalCents: 2500,
          feesCents: 250,
          totalCents: 2750,
        }}
        expiresAt={new Date(Date.now() + 12 * 60_000).toISOString()}
        reservationId="res_1"
        capture={capture}
        onAttemptChange={() => {}}
        onPaid={onPaid}
        onExpired={() => {}}
        onBack={() => {}}
      />
    )
  );
}

async function click(text: string) {
  const found = Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text)
  );
  if (!found) throw new Error(`No button "${text}"`);
  await act(async () => found.click());
}

function captured(name: string) {
  return capture.mock.calls
    .filter(([event]) => event === name)
    .map(([, props]) => props);
}

test('a failed Stripe.js load is reported, and a retry loads the form', async () => {
  mockLoadStripe.mockRejectedValueOnce(new Error('Failed to load Stripe.js'));
  mockCheckoutState = LOADING;
  await render();

  expect(container.textContent).toContain('The payment form didn’t load');
  expect(container.textContent).not.toContain('Still not loading?');
  expect(captured('checkout_payment_form_loaded')).toMatchObject([
    {
      loaded: false,
      failed_at: 'script',
      error_message: 'Failed to load Stripe.js',
      load_attempt: 1,
      reservation_id: 'res_1',
    },
  ]);

  mockCheckoutState = READY;
  await click('Try again');
  await click('form ready');

  expect(captured('checkout_payment_form_loaded')[1]).toMatchObject({
    loaded: true,
    load_attempt: 2,
  });
});

test('a second failed load adds things the buyer can try', async () => {
  mockLoadStripe.mockRejectedValue(new Error('Failed to load Stripe.js'));
  mockCheckoutState = LOADING;
  await render();
  await click('Try again');

  expect(container.textContent).toContain('Still not loading?');
  expect(captured('checkout_payment_form_loaded')[1]).toMatchObject({
    loaded: false,
    load_attempt: 2,
  });
});

test('a session that fails to start is reported with Stripe’s message', async () => {
  mockCheckoutState = {
    type: 'error',
    error: { message: 'Loading chunk 103 failed.' },
  };
  await render();

  expect(container.textContent).toContain('You haven’t been charged');
  expect(captured('checkout_payment_form_loaded')).toMatchObject([
    {
      loaded: false,
      failed_at: 'session',
      error_message: 'Loading chunk 103 failed.',
    },
  ]);
});

test('a load still pending after 15 seconds is reported and tells the buyer what to do', async () => {
  jest.useFakeTimers();
  mockCheckoutState = LOADING;
  await render();

  expect(captured('checkout_payment_load_slow')).toHaveLength(0);
  await act(async () => jest.advanceTimersByTime(15_000));

  expect(captured('checkout_payment_load_slow')).toMatchObject([
    { reservation_id: 'res_1', load_attempt: 1 },
  ]);
  expect(container.textContent).toContain('taking longer than usual');
});

test('a paid attempt reports each step once', async () => {
  mockConfirm.mockResolvedValue({ type: 'success' });
  await render();

  await click('form ready');
  await click('form ready');
  await click('card complete');
  await click('card complete');
  await click('Pay $27.50');

  expect(captured('checkout_payment_form_loaded')).toHaveLength(1);
  expect(captured('checkout_card_details_completed')).toHaveLength(1);
  expect(captured('checkout_pay_clicked')).toMatchObject([
    { pay_click_count: 1 },
  ]);
  expect(captured('checkout_confirm_finished')).toMatchObject([
    { outcome: 'success', pay_click_count: 1 },
  ]);
  expect(onPaid).toHaveBeenCalledTimes(1);
});

test('a declined card reports the error and lets the buyer pay again', async () => {
  mockConfirm.mockResolvedValue({
    type: 'error',
    error: {
      code: 'paymentFailed',
      message: 'Your card was declined.',
      paymentFailed: { declineCode: 'generic_decline' },
    },
  });
  await render();

  await click('Pay $27.50');

  expect(captured('checkout_confirm_finished')).toMatchObject([
    {
      outcome: 'error',
      error_code: 'paymentFailed',
      decline_code: 'generic_decline',
    },
  ]);
  expect(container.textContent).toContain('Your card was declined.');
  expect(onPaid).not.toHaveBeenCalled();
});

test('closing the sheet mid-payment sends no slow-confirm event', async () => {
  jest.useFakeTimers();
  mockConfirm.mockReturnValue(new Promise(() => {}));
  await render();

  await click('Pay $27.50');
  act(() => root.unmount());
  root = createRoot(container);
  jest.advanceTimersByTime(15_000);

  expect(captured('checkout_confirm_slow')).toHaveLength(0);
});
