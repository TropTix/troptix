import http from 'node:http';
import { E2E_FLAGS, FAKE_POSTHOG_PORT } from '../lib/env';

// Answers the server's flag checks with every flag in E2E_FLAGS on, and
// swallows captured events. The browser's PostHog calls are cut off in lib/test.ts.
function flagsBody() {
  return {
    featureFlags: Object.fromEntries(E2E_FLAGS.map((f) => [f, true])),
    flags: Object.fromEntries(
      E2E_FLAGS.map((key) => [
        key,
        {
          key,
          enabled: true,
          reason: { code: 'condition_match' },
          metadata: { id: 1, version: 1 },
        },
      ])
    ),
    featureFlagPayloads: {},
    errorsWhileComputingFlags: false,
  };
}

http
  .createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url?.startsWith('/flags') || req.url?.startsWith('/decide')) {
      res.end(JSON.stringify(flagsBody()));
      return;
    }
    res.end(JSON.stringify({ status: 1 }));
  })
  .listen(FAKE_POSTHOG_PORT, '127.0.0.1', () => {
    console.log(
      `fake posthog listening on http://127.0.0.1:${FAKE_POSTHOG_PORT}`
    );
  });
