---
title: Refunds — organizer and Platform Owner
status: active
created: 2026-12-01
tracking-issue: #678
---

# Refunds — organizer and Platform Owner

Let an Organizer refund some or all of the tickets in an order, show the
refund on the order and in the payouts ledger, and let a Platform Owner do the
same from the Platform View. Today TropTix has no refund path a person can
use. The only refund in the code is the automatic one when a payment lands
after its hold expired (ADR 0018). Every other refund is a hand edit against
the database and the Stripe dashboard. This plan replaces spike #320.

## Why now

Refunds block real organizers. The On Deck organizer sells 300 tickets a year
to buyers who know each other, and a waitlist fed by returned tickets is the
first thing they asked for. It cannot exist until a ticket can be refunded.
Earnings also overstate what an organizer is owed for as long as refunds
happen outside the app, and ADR 0028 left exactly one place in the ledger for
them to land.

## Decisions

Made with the user on 2026-12-01.

1. **The unit is a whole ticket.** The refunder picks tickets from a paid
   order. Each picked ticket moves to `REFUNDED`, its QR stops working, and
   the buyer gets that ticket's money back. No free-form amounts: every cent
   refunded maps to a ticket, so the ledger and the attendee list cannot
   disagree. A refund of every ticket is a full refund; there is no separate
   path.
2. **Fees follow Eventbrite.** By default the buyer gets back the ticket
   price and TropTix keeps its service fee. A box on the refund form,
   "Also refund the service fee", returns the fee to the buyer and charges it
   to the Organizer's earnings. TropTix never loses its fee. Eventbrite works
   this way; Luma always charges the fee to the organizer.
3. **Owner and Admins may refund.** The glossary already lists refunds under
   Admin parity. Scanners never see orders.
4. **An Organizer can only refund what they have not been paid.** A refund
   is refused if it would push the Organization's unpaid earnings below zero
   (see the ledger section). Past that line only a Platform Owner can refund,
   and the Organization's balance goes negative until later earnings cover
   it.
5. **A Platform Owner refunds through View-as.** The order page they already
   reach through View-as gains the same refund form, without the unpaid
   earnings limit. This widens ADR 0040, which kept refunds out of View-as
   and asked for a stored record before any wider grant. The `Refund` row is
   that record: it names who issued the refund. A new ADR records the grant.

## What the money does

For each refunded ticket, using its own stored `subtotal` and `fees`:

| Ticket sold with | Buyer paid  | Refund, fee kept | Refund, fee returned |
| ---------------- | ----------- | ---------------- | -------------------- |
| Passed fee       | price + fee | price            | price + fee          |
| Absorbed fee     | price       | price − fee      | price                |

The absorbed fee is derived the same way the ledger derives it today
(`fees = 0` on a priced ticket). In every row, **what the buyer gets back is
exactly what comes off the Organizer's earnings.** That one rule is what the
ledger subtracts.

Stripe does not return its processing fee on a refund. TropTix pays it, as it
pays every Stripe fee (ADR 0030).

Refunds draw on the platform balance, where every charge lands (ADR 0030).
Nothing moves on the Organizer's Connect account.

## Data model

One migration.

- **`Refund`** — `id`, `orderId`, `amountCents` (what the buyer gets back),
  `feeRefunded` (the box), `status` (`PENDING` | `SUCCEEDED` | `FAILED`),
  `stripeRefundId` (unique, nullable until Stripe answers), `reason`
  (optional free text, shown to the Organizer, never emailed),
  `issuedByUserId`, `createdAt`, `updatedAt`.
- **`Tickets.refundId`** — nullable FK to `Refund`. A ticket belongs to at
  most one refund, and the FK is the record of which.
- The order's own `status` does not change. "Partially refunded" and
  "Refunded" are derived from its tickets, so there is nothing to keep in
  sync.

`supabase/seed.sql` gains one paid order with one refunded ticket so the
preview branch shows both states.

## The refund write

`refundTickets(prisma, stripe, actor, { eventId, orderId, ticketIds,
refundFee, reason, viewAsOrganizerUserId })` in a new
`services/organizer-refunds.ts`.

1. Resolve scope through `resolveOrganizerScope` with View-as, as the ticket
   type writes do. Load the order scoped to the event, with its tickets.
2. Check: the order is `COMPLETED` and `PAID`, has a Stripe payment, and
   every picked ticket belongs to it and is not yet refunded or cancelled.
   Check-in still writes the legacy `AVAILABLE`/`NOT_AVAILABLE` pair, so
   "not refunded" means any of those or `VALID`/`USED`. Scanned tickets can
   be refunded; the form warns first. Check-in only flips un-scanned
   statuses, so a `REFUNDED` ticket can never scan.
3. In one transaction, holding a row lock on the Organization: compute the
   amount, apply the unpaid earnings limit unless the actor is a Platform
   Owner, insert the
   `Refund` as `PENDING`, and claim the tickets with a conditional update
   (`refundId IS NULL`). A count mismatch means another refund won the race;
   abort.
4. Outside the transaction: `stripe.refunds.create({ payment_intent, amount,
metadata: { refundId } })` with the `Refund` id as the idempotency key.
5. On success: set `stripeRefundId` and the status Stripe returned, move the
   tickets to `REFUNDED`, enqueue the buyer's email through the outbox, and
   log `platform_owner_write` when through View-as. A refunded ticket stays
   counted as sold; putting it back on sale waits for the waitlist work.
6. On a Stripe error (a disputed charge, for one): mark the `Refund`
   `FAILED`, release the tickets, and return the error to the form.

Payout request creation takes the same Organization lock, so a refund and
a request cannot both spend the same unpaid earnings. Today it relies only on
its one-open-request index, which does not cover this race.

A crash between 4 and 5 leaves a `PENDING` row with claimed tickets. The
webhook below settles it. When Stripe never saw the request, the
reservation-expiry cron resends it with the same key after five minutes, inside
Stripe's 24-hour idempotency window, and logs any refund older than that.

## Webhook

The reservation webhook handles `refund.created`, `refund.updated` and
`refund.failed`. `refund.created` settles a refund whose API answer was lost
without waiting for the cron. It finds the `Refund` by
`metadata.refundId`, records the final status, and on `failed` releases the
tickets back to their prior status and tells the Organizer on the order page.
A refund made in the Stripe dashboard has no `Refund` row; the webhook logs a
warning and changes nothing. Dashboard refunds stay possible but invisible to
the ledger, as today.

## Ledger

`computeBalances` (ADR 0028) gains one term per event:

```
earned(event) = max(0, Σ subtotal − absorbed fees) − Σ refunds(event)
```

`refunds(event)` is the sum of `amountCents` over `PENDING` and `SUCCEEDED`
refunds. It is subtracted **after** the existing clamp at zero and is not
clamped itself, so a refund that returns a fee on an absorbed ticket costs
the Organizer that fee, and a refund after payout leaves a deficit that later
earnings pay off. `available` keeps its floor at zero on screen.

**Unpaid earnings**, for decision 4, is all earned money across the
Organization's events, ignoring release timing, minus open and paid payout
requests. An Organizer can refund before their event ends even though
nothing is released yet.

Ticket revenue keeps its definition (face value before fees and refunds).
The event overview shows a separate "Refunded" figure beside it.

## UI

**Organizer order page** (`/organizer/events/[eventId]/orders/[orderId]`):

Mockups of three refund flows were compared on 2026-12-01; the user chose
the checklist dialog.

- The ticket card lists each ticket with its own state: refunded tickets
  struck through with a "Refunded" badge, scanned ones with "Checked in".
  Below the total, "Refunded" and "Net paid" lines appear once a refund
  exists.
- A "Refund tickets" button opens a dialog: a checkbox per refundable ticket
  with "Select all", a warning when a picked ticket was scanned, the
  "Also refund the service fee" switch, an optional reason ("Only your team
  sees this"), and a summary box: buyer gets back, comes off your earnings,
  service fee kept by TropTix. The confirm button names the amount
  ("Refund $45.00").
- If the unpaid earnings limit blocks the refund, the dialog shows the
  unpaid amount against the refund, tells the Organizer to contact TropTix,
  and disables the button. Through View-as the same dialog lets the refund
  through and says what the Organization's balance will become.
- A "Refunds" card lists each refund: when, who, which tickets, the amount,
  whether the fee went back, the reason, and its status.

**Orders list** shows a "Partially refunded" or "Refunded" badge and gains
a Refunded filter.

**Payouts page** gains a card that shows how earnings add up: ticket sales,
minus refunds, equals earned.

**Platform Owner**: a new `/organizer/platform/refunds` page lists every
refund across Organizations, newest first, with the Organization, event,
order, amount, who issued it and status, each linking to the order through
View-as. Refunding happens on that order page.

**Buyer**: a refund email through the outbox, naming the event, the tickets,
the amount, and whether the fee came back. The order and ticket pages show
refunded tickets as refunded and hide their QR codes.

## Out of scope

- Free and complimentary orders. They hold no money, so voiding one is a
  ticket cancellation, a separate change.
- Buyer-requested refunds and a refund policy shown at checkout.
- Cancelling an event and refunding every order at once. It builds on this
  write later.
- Mirroring refunds made in the Stripe dashboard.
- Disputes. They keep their current notice; a lost dispute is not yet a
  ledger entry.

## Phases

The UI ships dark behind a `refunds` PostHog flag: the order page's refund
button, the server action and the Platform Refunds page. Rollout goes staff,
then named organizers, then everyone; the flag comes out in its own PR after
that.

1. **Model, write and ledger.** Migration, seed, `refundTickets`, the ledger
   term, the Organization lock on payout requests, the buyer email, unit and
   DB tests. No UI.
2. **Organizer UI.** Refund dialog, refunds card, list badge, payouts line,
   buyer order and ticket pages.
3. **Platform Owner.** View-as refund without the limit, the refunds page,
   ADR 0041.
4. **Webhook and launch.** `refund.updated` handling, an e2e test against
   fake Stripe, glossary update. The flag stays.

## Testing

- Unit: the amount table above for both fee modes, with and without the fee
  box; the unpaid earnings limit at, just under and just over the line; a
  Platform Owner past it; a ticket already refunded; a ticket from another
  order; a non-paid order.
- DB: two refunds racing for the same ticket, one wins; ledger totals before
  and after a refund, including a refund after payout leaving a deficit.
- E2E (fake Stripe, ADR 0034): an Organizer refunds one of two tickets and
  sees the badge, the refunds card and the lower payouts figure; the
  refunded ticket's QR no longer checks in.
- Preview branch: the seeded refunded order shows on its event's orders
  page.
