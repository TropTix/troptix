import http from 'node:http';
import { FAKE_AUTH_PORT as PORT } from '../lib/env';

// A stand-in for Supabase Auth. The app verifies HS256 sessions by asking the
// auth server for the user, so this answers that one call with the identity
// the test's cookie claims (lib/auth.ts). Nothing is signed or checked.

function claimsFrom(token: string): Record<string, unknown> {
  const payload = token.split('.')[1] ?? '';
  const json = Buffer.from(
    payload.replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  ).toString('utf8');
  return JSON.parse(json);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  res.setHeader('content-type', 'application/json');
  if (url.pathname === '/auth/v1/health') {
    res.end(JSON.stringify({ name: 'fake-auth', version: '0' }));
    return;
  }
  if (url.pathname === '/auth/v1/.well-known/jwks.json') {
    res.end(JSON.stringify({ keys: [] }));
    return;
  }
  if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    try {
      const claims = claimsFrom(token);
      const now = new Date().toISOString();
      res.end(
        JSON.stringify({
          id: claims.sub,
          aud: 'authenticated',
          role: 'authenticated',
          email: claims.email,
          email_confirmed_at: now,
          app_metadata: { provider: 'email', providers: ['email'] },
          user_metadata: {},
          identities: [],
          created_at: now,
          updated_at: now,
        })
      );
    } catch {
      res.statusCode = 401;
      res.end(JSON.stringify({ message: 'invalid token' }));
    }
    return;
  }
  res.statusCode = 404;
  res.end(
    JSON.stringify({ message: `fake-auth: no route for ${url.pathname}` })
  );
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`fake auth listening on http://127.0.0.1:${PORT}`);
});
