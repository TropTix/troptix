/**
 * @jest-environment node
 */

jest.mock('@/lib/supabase/server', () => ({
  createClient: jest.fn(),
}));
jest.mock('next/server', () => ({
  ...jest.requireActual('next/server'),
  after: (task: () => unknown) => task(),
}));
jest.mock('@/server/lib/analytics', () => ({
  captureSignInFailed: jest.fn(),
}));

import type { AuthError } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { captureSignInFailed } from '@/server/lib/analytics';
import { GET } from './route';

const mockCreateClient = createClient as jest.Mock;
const mockCaptureSignInFailed = captureSignInFailed as jest.Mock;

const APP_ORIGIN = 'https://example.com';

function makeRequest(query: string, next?: string) {
  return new NextRequest(`${APP_ORIGIN}/auth/callback${query}`, {
    headers: next ? { cookie: `auth_next=${encodeURIComponent(next)}` } : {},
  });
}

function mockSupabase({
  exchangeError = null,
  verifyError = null,
}: {
  exchangeError?: Partial<AuthError> | null;
  verifyError?: Partial<AuthError> | null;
} = {}) {
  mockCreateClient.mockResolvedValue({
    auth: {
      exchangeCodeForSession: jest.fn(async () => ({ error: exchangeError })),
      verifyOtp: jest.fn(async () => ({ error: verifyError })),
    },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('redirect target', () => {
  it.each([
    ['absent', undefined],
    ['//evil.example', '//evil.example'],
    ['https://evil.example', 'https://evil.example'],
    ['\\evil.example', '\\evil.example'],
  ])('a next cookie of %s stays on the app origin', async (_label, next) => {
    mockSupabase();
    const res = await GET(makeRequest('?code=abc123', next));
    expect(new URL(res.headers.get('location')!).origin).toBe(APP_ORIGIN);
  });

  it('clears the next cookie once used', async () => {
    mockSupabase();
    const res = await GET(makeRequest('?code=abc123', '/orders'));
    expect(res.headers.get('set-cookie')).toMatch(/^auth_next=;/);
  });
});

describe('flow cases', () => {
  it('redirects to the next cookie on a successful code exchange', async () => {
    mockSupabase();
    const request = makeRequest('?code=abc123', '/orders');

    const res = await GET(request);
    const location = res.headers.get('location')!;

    expect(new URL(location).host).toBe('example.com');
    expect(new URL(location).pathname).toBe('/orders');
  });

  it('redirects to the next cookie on a successful token_hash + type verification', async () => {
    mockSupabase();
    const request = makeRequest('?token_hash=tok123&type=email', '/orders');

    const res = await GET(request);
    const location = res.headers.get('location')!;

    expect(new URL(location).host).toBe('example.com');
    expect(new URL(location).pathname).toBe('/orders');
  });

  it('redirects to sign-in with an error when neither code nor token_hash is present', async () => {
    mockSupabase();
    const request = makeRequest('', '/orders');

    const res = await GET(request);
    const location = res.headers.get('location')!;

    expect(location).toBe(`${APP_ORIGIN}/auth/signin?error=auth`);

    const resNoType = await GET(makeRequest('?token_hash=tok123', '/orders'));
    expect(resNoType.headers.get('location')).toBe(
      `${APP_ORIGIN}/auth/signin?error=auth`
    );
  });

  it('redirects to sign-in with an error when Supabase returns an error', async () => {
    mockSupabase({ exchangeError: new Error('nope') });
    const request = makeRequest('?code=abc123', '/orders');

    const res = await GET(request);
    const location = res.headers.get('location')!;

    expect(location).toBe(`${APP_ORIGIN}/auth/signin?error=auth`);
  });

  it('does not report a bad or expired link', async () => {
    mockSupabase({ verifyError: { message: 'expired', status: 403 } });

    await GET(makeRequest('?token_hash=tok123&type=email'));

    expect(mockCaptureSignInFailed).not.toHaveBeenCalled();
  });

  it('reports a server error from Supabase', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSupabase({
      exchangeError: { message: 'db', status: 500, code: 'unexpected_failure' },
    });

    const res = await GET(makeRequest('?code=abc123'));

    expect(res.headers.get('location')).toBe(
      `${APP_ORIGIN}/auth/signin?error=auth`
    );
    expect(mockCaptureSignInFailed).toHaveBeenCalledWith({
      status: 500,
      errorCode: 'unexpected_failure',
    });
  });

  it('reports a server_error redirect from Supabase (Google sign-in)', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSupabase();

    await GET(makeRequest('?error=server_error&error_code=unexpected_failure'));

    expect(mockCaptureSignInFailed).toHaveBeenCalledWith({
      errorCode: 'unexpected_failure',
    });
  });
});
