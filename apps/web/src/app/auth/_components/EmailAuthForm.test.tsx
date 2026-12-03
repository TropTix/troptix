import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mockSignIn = jest.fn();
const mockVerify = jest.fn();
const mockCapture = jest.fn();
const mockPush = jest.fn();
let widgetMounts = 0;

jest.mock('@/lib/supabaseAuth', () => ({
  sendSignInCode: (...args: unknown[]) => mockSignIn(...args),
  verifyEmailOtp: (...args: unknown[]) => mockVerify(...args),
  signInWithGoogle: jest.fn(),
}));
jest.mock('posthog-js/react', () => ({
  usePostHog: () => ({ capture: mockCapture }),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
}));
jest.mock('sonner', () => ({
  toast: { error: (msg: string) => mockToastError(msg), success: jest.fn() },
}));
const mockToastError = jest.fn();
jest.mock('@marsidev/react-turnstile', () => ({
  Turnstile: ({
    onSuccess,
    onError,
  }: {
    onSuccess: (token: string) => void;
    onError: () => void;
  }) => {
    useEffect(() => {
      widgetMounts += 1;
    }, []);
    return (
      <div>
        <button type="button" onClick={() => onSuccess(`tok-${widgetMounts}`)}>
          solve
        </button>
        <button type="button" onClick={() => onError()}>
          fail
        </button>
      </div>
    );
  },
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
// input-otp measures its container with APIs jsdom does not implement.
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
document.elementFromPoint = () => null;

let EmailAuthForm: typeof import('./EmailAuthForm').EmailAuthForm;
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'test-site-key';
  ({ EmailAuthForm } = await import('./EmailAuthForm'));
});

beforeEach(() => {
  mockSignIn.mockReset().mockResolvedValue({ error: null });
  mockVerify.mockReset();
  mockCapture.mockReset();
  mockToastError.mockReset();
  mockPush.mockReset();
  sessionStorage.clear();
  widgetMounts = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<EmailAuthForm next="/organizer/events" />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

function button(text: string) {
  const found = Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text)
  );
  if (!found) throw new Error(`No button "${text}"`);
  return found;
}

async function click(text: string) {
  await act(async () => button(text).click());
}

function typeEmail(value: string) {
  const input = container.querySelector(
    'input[type=email]'
  ) as HTMLInputElement;
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )!.set!;
  act(() => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('waits for a token, sends it, and gets a fresh one for the resend', async () => {
  jest.useFakeTimers();
  typeEmail('buyer@example.com');
  expect(button('Checking your browser').disabled).toBe(true);

  await click('solve');
  await click('Email me a sign-in code');

  expect(mockSignIn).toHaveBeenCalledWith('buyer@example.com', 'tok-1');
  expect(container.textContent).toContain('Check your email');
  expect(widgetMounts).toBe(2);

  for (let s = 0; s < 45; s++) act(() => jest.advanceTimersByTime(1000));
  expect(button('resend the code').disabled).toBe(true);

  await click('solve');
  await click('resend the code');
  expect(mockSignIn).toHaveBeenLastCalledWith('buyer@example.com', 'tok-2');
});

test('sends without a token when the widget errors', async () => {
  typeEmail('buyer@example.com');
  await click('fail');
  await click('Email me a sign-in code');

  expect(mockSignIn).toHaveBeenCalledWith('buyer@example.com', undefined);
});

async function reachCodeStep() {
  typeEmail('buyer@example.com');
  await click('solve');
  await click('Email me a sign-in code');
  const otp = container.querySelector(
    'input[autocomplete="one-time-code"]'
  ) as HTMLInputElement;
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )!.set!;
  await act(async () => {
    setValue.call(otp, '123456');
    otp.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('a server error on verify says to try again and reports it', async () => {
  mockVerify.mockResolvedValue({
    error: { message: 'db', status: 500, code: 'unexpected_failure' },
  });
  await reachCodeStep();
  await click('Verify code');

  expect(mockToastError).toHaveBeenCalledWith(
    "We couldn't finish signing you in. Please try again."
  );
  expect(mockCapture).toHaveBeenCalledWith('auth_sign_in_failed', {
    source: 'code',
    status: 500,
    error_code: 'unexpected_failure',
  });
});

test('a wrong code is not reported', async () => {
  mockVerify.mockResolvedValue({
    error: { message: 'expired', status: 403, code: 'otp_expired' },
  });
  await reachCodeStep();
  await click('Verify code');

  expect(mockToastError).toHaveBeenCalledWith(
    'That code is invalid or expired. Try again or resend it.'
  );
  expect(mockCapture).not.toHaveBeenCalled();
});

test('a good code returns the buyer to where they were going', async () => {
  mockVerify.mockResolvedValue({ error: null });
  await reachCodeStep();

  expect(mockPush).toHaveBeenCalledWith('/organizer/events');
});

test('trims and lowercases the address before sending', async () => {
  typeEmail('  Buyer@Example.COM ');
  await click('solve');
  await click('Email me a sign-in code');

  expect(mockSignIn).toHaveBeenCalledWith('buyer@example.com', 'tok-1');
});

test('a rate limit says to wait instead of retrying now', async () => {
  mockSignIn.mockResolvedValue({
    error: { message: 'rate', status: 429, code: 'over_email_send_rate_limit' },
  });
  typeEmail('buyer@example.com');
  await click('solve');
  await click('Email me a sign-in code');

  expect(mockToastError).toHaveBeenCalledWith(
    'Too many codes requested. Wait a minute, then try again.'
  );
  expect(container.textContent).not.toContain('Check your email');
});

test('a reload of the code step keeps the address', async () => {
  typeEmail('buyer@example.com');
  await click('solve');
  await click('Email me a sign-in code');

  act(() => root.unmount());
  root = createRoot(container);
  act(() => root.render(<EmailAuthForm />));

  expect(container.textContent).toContain('We sent a 6-digit code to');
  expect(container.textContent).toContain('buyer@example.com');
});

test('a good code forgets the address', async () => {
  mockVerify.mockResolvedValue({ error: null });
  await reachCodeStep();

  expect(sessionStorage.length).toBe(0);
});
