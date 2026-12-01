# 41. Organizer activity is logged to PostHog

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

We could not answer "when was this ticket type changed, and by whom?". A row keeps one `updatedAt`, and a sale moves it too, because Prisma bumps it on every update. Nothing recorded what an organizer changed.

## Decision

Each organizer write captures one PostHog event on the server. The names live in `ORGANIZER_EVENTS` and `PLATFORM_EVENTS` in `packages/api/src/contracts/analytics.ts`:

- Events and ticket types: created, updated, published, unpublished, and a manual check-in toggle from the attendee list. Door scans are not logged; the ticket already stores them.
- Organizations: created, updated. Switching between Organizations is navigation, not a change, and is not logged.
- Payouts: requested, cancelled, terms accepted, Stripe onboarding started and returned.
- Platform Owner payout writes, named `platform_*`: request resolved, sent via Stripe, setup step set, policy set. Their `organization_id` is the target Organization.

- The distinct id is the acting user's id, the same id the browser identifies with, so the action lands on that person's timeline. Under View-as the actor is the Platform Owner and `organizer_user_id` is the organizer.
- An update carries `changes`: each changed field with its value before and after. A save that changes nothing captures nothing.
- The write services build the record, because only they hold the stored row and the scope. They hand it to an `OrganizerActivityLog` the caller passes in; the web app's log captures after the response.
- A failed capture never fails the write.

We chose PostHog over an audit table because the history is for us to read, not for the product to show, and PostHog already holds the checkout and auth events we read beside it.

## Consequences

- The history starts the day this ships. Earlier edits stay unknown.
- A capture can be lost: it runs after the write commits, outside the transaction. This is a log for investigation, not a ledger. If organizers ever need to see their own history in the product, that needs a table.
- PostHog's retention bounds how far back the history goes.
- A new organizer write path must record its own activity; nothing enforces it.
- Field values, access codes included, are sent to PostHog. Text over 200 characters is sent as its length only. Payout references, which can be bank transaction references, are not sent.
