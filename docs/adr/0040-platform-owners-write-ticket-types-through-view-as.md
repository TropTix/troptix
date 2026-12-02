# 40. Platform Owners write ticket types through View-as

- **Status:** Accepted (the refunds clause of "No other write takes View-as" is superseded by ADR 0041)
- **Date:** 2026-11-30

## Context

[ADR 0018](0018-admin-view-is-read-only-view-as.md) made View-as read-only: a Platform Owner can see an Organizer's dashboard but cannot change anything in it. [ADR 0024](0024-org-level-membership-org-owns-events.md) kept that rule.

A support case showed the cost. No buyer could pay for one Organizer's event, and the quickest test was a cheap ticket type behind an access code that we could buy ourselves. Only the Owner could add it. Our choices were to wait for the Organizer or to write rows into the production database by hand, which skips every check the app makes.

ADR 0018 turned writes down for two reasons: the old bypass was spread through the organizer services, and nothing recorded who made a change.

## Decision

A Platform Owner can create and update ticket types, access code included, in the Organization they are viewing through View-as.

- The grant is still spent in one place. The two ticket type write services pass `viewAsOrganizerUserId` to `resolveOrganizerScope`, the same gate the reads use. Anyone who is not a Platform Owner stays in their own scope whatever they send.
- Every such write logs one `platform_owner_write` line naming the Platform Owner, the Organizer, the Organization, the event and the ticket type.
- The paid-ticketing gate reads the viewed Organization, so a Platform Owner cannot add a paid ticket type to an Organization that is not approved to sell.
- No other write takes View-as. Event edits, publishing, orders, refunds, members and money stay with the Owner.

## Consequences

- We can set up a test purchase on a live event without the Organizer and without touching the database.
- A Platform Owner can now change what an Organizer sells. The change shows on the public event page as the Organizer's own. We tell the Organizer when we do it; nothing in the product does that for us.
- The audit record is a server log line, kept only as long as the host keeps logs. A wider grant needs a stored record first.
- View-as resolves to the Organization the Organizer touched last. For an Organizer who owns several, a write can miss the event and return not found, as the reads already do.
- Each further write that takes View-as is its own decision and its own ADR. This one does not open the rest.
