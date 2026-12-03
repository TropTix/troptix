export const AUTH_NEXT_COOKIE = 'auth_next';

const PROBE_ORIGIN = 'http://probe.invalid';

// Parse, then compare origins: a string check like startsWith('/') misses the
// shapes a URL parser folds into the authority (`//x`, `\x`, `/\x`).
export function safeNextPath(next: string | null | undefined): string {
  if (!next) return '/';
  try {
    const url = new URL(next, PROBE_ORIGIN);
    if (url.origin !== PROBE_ORIGIN) return '/';
    if (url.pathname === '/auth' || url.pathname.startsWith('/auth/')) {
      return '/';
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}

export function signInHref(next: string | null | undefined): string {
  const path = safeNextPath(next);
  return path === '/'
    ? '/auth/signin'
    : `/auth/signin?next=${encodeURIComponent(path)}`;
}
