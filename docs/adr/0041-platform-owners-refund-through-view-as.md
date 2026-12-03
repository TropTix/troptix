# 41. Platform Owners refund through View-as

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

[ADR 0040](0040-platform-owners-write-ticket-types-through-view-as.md) let Platform Owners write ticket types through View-as and kept every other write, refunds included, with the Organization. It said each further write is its own decision, and that a wider grant needs a stored record first, because a server log line does not last.

The refunds plan ([2026-12-refunds](../plans/2026-12-refunds.md)) limits an Organizer to refunds that fit inside their unpaid earnings. Past that line, someone still has to be able to refund a buyer: an Organizer who has been paid out may owe a buyer money, and the buyer should not wait on the Organizer to settle with us first. That someone is TropTix.

## Decision

A Platform Owner can refund tickets on any order they open through View-as, without the unpaid earnings limit.

- The grant is spent in one place, as before: `refundTickets` passes `viewAsOrganizerUserId` to `resolveOrganizerScope`. Anyone who is not a Platform Owner stays in their own scope whatever they send, and keeps the limit.
- The `Refund` row is the stored record ADR 0040 asked for. `issuedByUserId` names the Platform Owner, not the Organizer, and the row lasts as long as the order. The `platform_owner_write` log line is still written.
- A refund past the limit leaves the Organization's balance negative. Later earnings pay it off before anything new becomes available (ADR 0028's ledger, with refunds as a term).
- The Platform View lists every refund across Organizations at `/organizer/platform/refunds`, so a Platform Owner can see what was refunded, by whom, and open the order.

## Consequences

- We can refund a buyer the same day, whatever the Organizer's balance.
- A Platform Owner can now spend an Organization's future earnings. The order page and the platform list both show who issued each refund. Nothing in the product tells the Organizer we did it; we tell them.
- The refunds list marks refunds a Platform Owner issued on an Organization they do not own, but not whether a given refund went past the limit. If we need that, it is a column on `Refund`, written at the time of the refund, since the balance at that moment cannot be rebuilt later.
- Every other View-as write still needs its own ADR.
