'use client';

import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from '@/components/ui/input-otp';
import { Input } from '@/components/ui/input';
import { sendSignInCode, verifyEmailOtp } from '@/lib/supabaseAuth';
import type { AuthError } from '@supabase/supabase-js';
import { zodResolver } from '@hookform/resolvers/zod';
import { Turnstile } from '@marsidev/react-turnstile';
import { AUTH_EVENTS } from '@troptix/api/analytics';
import { usePostHog } from 'posthog-js/react';
import { REGEXP_ONLY_DIGITS } from 'input-otp';
import { useRouter } from 'next/navigation';
import {
  type CSSProperties,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormDivider } from './FormDivider';
import { GoogleSignInButton } from './GoogleSignInButton';

const RESEND_COOLDOWN_SECONDS = 45;
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

const emailSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Please enter a valid email address'),
});
const codeSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your email'),
});

type EmailValues = z.infer<typeof emailSchema>;
type CodeValues = z.infer<typeof codeSchema>;

// sessionStorage so a reload of the code step keeps the address (this tab only).
const SENT_TO_KEY = 'troptix.signin.sentTo';
const sentToListeners = new Set<() => void>();

function readSentTo() {
  try {
    return sessionStorage.getItem(SENT_TO_KEY);
  } catch {
    return null;
  }
}

function writeSentTo(email: string | null) {
  try {
    if (email) sessionStorage.setItem(SENT_TO_KEY, email);
    else sessionStorage.removeItem(SENT_TO_KEY);
  } catch {
    // Storage blocked: the code step just won't survive a reload.
  }
  sentToListeners.forEach((listener) => listener());
}

function subscribeSentTo(listener: () => void) {
  sentToListeners.add(listener);
  return () => {
    sentToListeners.delete(listener);
  };
}

function sendErrorMessage(error: AuthError) {
  switch (error.code) {
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'Too many codes requested. Wait a minute, then try again.';
    case 'captcha_failed':
      return "We couldn't check that you're human. Reload the page and try again.";
    case 'email_address_invalid':
      return "That address can't receive email. Check it and try again.";
    default:
      return 'Could not send your email. Please try again in a moment.';
  }
}

const decoyStyle: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  opacity: 0,
  pointerEvents: 'none',
};

export function EmailAuthForm({ next = '/' }: { next?: string }) {
  const router = useRouter();
  const posthog = usePostHog();
  const sentTo = useSyncExternalStore(subscribeSentTo, readSentTo, () => null);
  const [resendIn, setResendIn] = useState(0);
  const [captchaToken, setCaptchaToken] = useState<string>();
  const [captchaFailed, setCaptchaFailed] = useState(false);
  const [captchaKey, setCaptchaKey] = useState(0);
  // A widget that errors sends no token; Supabase decides whether that is allowed.
  const captchaPending =
    Boolean(TURNSTILE_SITE_KEY) && !captchaToken && !captchaFailed;

  const emailForm = useForm<EmailValues>({
    resolver: zodResolver(emailSchema),
    defaultValues: { email: '' },
  });
  const codeForm = useForm<CodeValues>({
    resolver: zodResolver(codeSchema),
    defaultValues: { code: '' },
  });

  // Resend cooldown countdown (also keeps us under Supabase's per-email limit).
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const sendCode = async (email: string) => {
    const { error } = await sendSignInCode(email, captchaToken);
    // Turnstile tokens are single-use: remount the widget for a fresh one.
    setCaptchaToken(undefined);
    setCaptchaKey((k) => k + 1);
    if (error) {
      toast.error(sendErrorMessage(error));
      return false;
    }
    setResendIn(RESEND_COOLDOWN_SECONDS);
    return true;
  };

  const onSendEmail = async ({ email }: EmailValues) => {
    if (await sendCode(email)) writeSentTo(email);
  };

  const onVerifyCode = async ({ code }: CodeValues) => {
    if (!sentTo) return;
    const { error } = await verifyEmailOtp(sentTo, code);
    // A 5xx is our side failing (e.g. the provisioning trigger, ADR 0036); the
    // code itself may still be good, so keep it for the retry.
    if (error && (error.status ?? 0) >= 500) {
      posthog.capture(AUTH_EVENTS.signInFailed, {
        source: 'code',
        status: error.status,
        error_code: error.code,
      });
      toast.error("We couldn't finish signing you in. Please try again.");
      return;
    }
    if (error) {
      toast.error('That code is invalid or expired. Try again or resend it.');
      codeForm.reset();
      return;
    }
    writeSentTo(null);
    toast.success('Signed in!');
    router.push(next);
    router.refresh();
  };
  const submitCode = codeForm.handleSubmit(onVerifyCode);

  const captcha = TURNSTILE_SITE_KEY ? (
    <Turnstile
      key={captchaKey}
      siteKey={TURNSTILE_SITE_KEY}
      onSuccess={(token) => {
        setCaptchaToken(token);
        setCaptchaFailed(false);
      }}
      onExpire={() => setCaptchaToken(undefined)}
      onError={() => setCaptchaFailed(true)}
      options={{ appearance: 'interaction-only', theme: 'auto' }}
      className="flex justify-center mt-4"
    />
  ) : null;

  if (sentTo) {
    return (
      <>
        <div className="max-w-md mx-auto text-center">
          <h2 className="text-2xl font-bold text-foreground mb-2">
            Check your email
          </h2>
          <p className="text-muted-foreground mb-8">
            We sent a 6-digit code to{' '}
            <span className="font-medium text-foreground">{sentTo}</span>. Enter
            it below.
          </p>

          <Form {...codeForm}>
            <form onSubmit={submitCode} className="space-y-6" noValidate>
              {/* Autofill decoys: absorb username/password autofill so it doesn't
                dump the email into the OTP boxes; display:none would be skipped. */}
              <input
                type="text"
                name="username"
                autoComplete="username"
                tabIndex={-1}
                aria-hidden="true"
                style={decoyStyle}
              />
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                tabIndex={-1}
                aria-hidden="true"
                style={decoyStyle}
              />
              <FormField
                control={codeForm.control}
                name="code"
                render={({ field }) => (
                  <FormItem className="flex flex-col items-center">
                    <FormControl>
                      <InputOTP
                        maxLength={6}
                        pattern={REGEXP_ONLY_DIGITS}
                        value={field.value}
                        onChange={field.onChange}
                        onComplete={() => submitCode()}
                        containerClassName="justify-center"
                        autoComplete="one-time-code"
                        autoFocus
                        data-1p-ignore="true"
                        data-lpignore="true"
                        data-form-type="other"
                      >
                        <InputOTPGroup>
                          <InputOTPSlot index={0} />
                          <InputOTPSlot index={1} />
                          <InputOTPSlot index={2} />
                          <InputOTPSlot index={3} />
                          <InputOTPSlot index={4} />
                          <InputOTPSlot index={5} />
                        </InputOTPGroup>
                      </InputOTP>
                    </FormControl>
                    <FormMessage className="mt-2" />
                  </FormItem>
                )}
              />

              <Button
                type="submit"
                className="w-full h-12 font-medium"
                disabled={codeForm.formState.isSubmitting}
              >
                {codeForm.formState.isSubmitting
                  ? 'Verifying...'
                  : 'Verify code'}
              </Button>
            </form>
          </Form>

          <p className="text-sm text-muted-foreground mt-6">
            Didn&apos;t get it? Check your spam folder
            {resendIn > 0 ? (
              <>, or resend in {resendIn}s.</>
            ) : (
              <>
                , or{' '}
                <button
                  type="button"
                  className="text-primary hover:underline font-medium disabled:opacity-50 disabled:no-underline"
                  disabled={captchaPending}
                  onClick={() => sendCode(sentTo)}
                >
                  resend the code
                </button>
                .
              </>
            )}
          </p>
          <button
            type="button"
            className="text-sm text-muted-foreground hover:text-foreground hover:underline mt-3"
            onClick={() => {
              writeSentTo(null);
              setResendIn(0);
              codeForm.reset();
            }}
          >
            Use a different email
          </button>
        </div>
        {captcha}
      </>
    );
  }

  return (
    <>
      <div className="max-w-md mx-auto">
        <GoogleSignInButton next={next} />

        <FormDivider />

        <Form {...emailForm}>
          <form
            onSubmit={emailForm.handleSubmit(onSendEmail)}
            className="space-y-4"
            noValidate
          >
            <FormField
              control={emailForm.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="font-medium">Email</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="email"
                      placeholder="Enter your email address"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <Button
              type="submit"
              className="w-full h-12 font-medium"
              disabled={emailForm.formState.isSubmitting || captchaPending}
            >
              {emailForm.formState.isSubmitting
                ? 'Sending...'
                : captchaPending
                  ? 'Checking your browser…'
                  : 'Email me a sign-in code'}
            </Button>
          </form>
        </Form>
      </div>
      {captcha}
    </>
  );
}
