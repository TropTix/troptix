import { createClient } from '@/lib/supabase/client';
import { AUTH_NEXT_COOKIE } from '@/lib/signInRedirect';

export async function sendSignInCode(email: string, captchaToken?: string) {
  const supabase = createClient();
  return supabase.auth.signInWithOtp({ email, options: { captchaToken } });
}

/**
 * Verify the 6-digit code from the sign-in email (the `{{ .Token }}` in the
 * template). `type: 'email'` covers both the signup and returning-login cases.
 */
export async function verifyEmailOtp(email: string, token: string) {
  const supabase = createClient();
  return supabase.auth.verifyOtp({ email, token, type: 'email' });
}

// A cookie, not ?next= on redirectTo: Supabase falls back to the Site URL when
// redirectTo misses its allow list, and query strings make a miss likely.
export async function signInWithGoogle(next: string) {
  document.cookie = `${AUTH_NEXT_COOKIE}=${encodeURIComponent(next)}; Path=/; Max-Age=600; SameSite=Lax`;
  const supabase = createClient();
  return supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${window.location.origin}/auth/callback`,
      queryParams: { prompt: 'select_account' },
    },
  });
}

export async function signOut() {
  const supabase = createClient();
  return supabase.auth.signOut();
}
