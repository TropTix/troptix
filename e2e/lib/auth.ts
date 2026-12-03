import { randomUUID } from 'node:crypto';
import type { BrowserContext } from '@playwright/test';
import { BASE_URL, FAKE_AUTH_URL } from './env';
import { query } from './db';

function b64url(input: string): string {
  return Buffer.from(input).toString('base64url');
}

// The session @supabase/ssr keeps in its cookie, with an unsigned JWT that
// scripts/fake-auth.ts reads back as the signed-in user.
function sessionCookie(authUserId: string, email: string): string {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 60 * 60;
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      aud: 'authenticated',
      exp,
      iat: now,
      iss: `${FAKE_AUTH_URL}/auth/v1`,
      sub: authUserId,
      email,
      role: 'authenticated',
      session_id: randomUUID(),
    })
  );
  const session = {
    access_token: `${header}.${payload}.${b64url('unsigned')}`,
    refresh_token: 'e2e-refresh',
    token_type: 'bearer',
    expires_in: exp - now,
    expires_at: exp,
    user: {
      id: authUserId,
      aud: 'authenticated',
      role: 'authenticated',
      email,
    },
  };
  return 'base64-' + b64url(JSON.stringify(session));
}

/**
 * Signs the browser in as an existing "Users" row. A confirmed auth.users row
 * with the same email links to it through the provisioning trigger, the way a
 * real sign-in would. Returns a cleanup to run after the Users row is gone.
 */
export async function signInAs(
  context: BrowserContext,
  user: { email: string }
): Promise<() => Promise<void>> {
  const authUserId = randomUUID();
  await query(
    `insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at,
       created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
     values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       $2, now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}')`,
    [authUserId, user.email]
  );
  const ref = new URL(FAKE_AUTH_URL).hostname.split('.')[0];
  await context.addCookies([
    {
      name: `sb-${ref}-auth-token`,
      value: sessionCookie(authUserId, user.email),
      url: BASE_URL,
      sameSite: 'Lax',
    },
  ]);
  return async () => {
    await query(
      `update public."Users" set "authUserId" = null where "authUserId" = $1`,
      [authUserId]
    );
    await query(`delete from auth.users where id = $1`, [authUserId]);
  };
}
