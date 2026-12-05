---
title: Venue-local event times
status: active
created: 2026-12-03
tracking-issue: #696
---

# Venue-local event times

Build what [ADR 0021](../adr/0021-event-times-are-venue-local.md) decided in
July: every Event stores its own time zone, every Event time renders in that
zone with a label, and the event form writes times in that zone. Operational
timestamps render in the viewer's zone through `<LocalTime>`. Today only
`<LocalTime>` exists, and only the payouts and refunds screens use it.

## Why now

A review on 2026-12-03 found the same Event start rendered in three zones:

| Zone                   | Where                                                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `America/New_York`     | `dateUtils.ts` helpers: event page, order page, organizer lists. A second copy in `EmailConfirmation.tsx`.              |
| The server's zone, UTC | `format()` and `toLocale*` in Server Components: `orders/page.tsx` (time of day), `organizer/platform/events/page.tsx`. |
| The viewer's device    | `TicketDisplay.tsx`, `PaymentStep.tsx`, `SuccessTicket.tsx`, and the mobile app's event screens.                        |

The worst case is the ticket: a Patron abroad sees a door time several hours
off. Door staff on the mobile app see the time in their phone's zone, which
can differ from the ticket. The New York helpers are an hour late for Jamaica
from March to November, because Jamaica does not change its clocks.

On the way in, `combineDateTime` builds the stored moment with `setHours`, in
the organizer's browser zone. What "7:00 PM" means depends on where the
organizer sat when they typed it.

The ADR expected a free backfill because every event was past. That is no
longer true. Each month we wait, more upcoming events and sold tickets have to
be carried across.

## Decisions

1. **`Events.timeZone text NOT NULL`**, an IANA name such as
   `America/Jamaica`, with no default. Ticket types have no zone of their own:
   a sale window is in its Event's zone.
2. **Moments stay as they are.** No `timestamptz`, no stored wall-clock text.
   The stored moment plus `Events.timeZone` is the whole model (ADR 0021
   rule 1).
3. **One shared package, `@troptix/datetime`.** Web, mobile and the email
   package all need it, and none of them can import from `apps/web`. It holds
   the Event formatters, the "is today" check, the two conversion
   functions and the venue zone guess (decision 6), and nothing else. Conversions use `TZDate` from `@date-fns/tz`,
   the official time zone package for date-fns v4 (which `apps/web` already
   uses). Formatting uses `Intl.DateTimeFormat` with `timeZone` set, which
   needs no library. `date-fns-tz`, last published in September 2024, leaves
   the repo with the New York helpers in phase 4.
4. **Formatters take the Event, not a `Date`.** A small set of names covers
   every screen:

   ```ts
   eventDate(event); // Sat, Aug 15, 2026
   eventTime(event); // 6:00 PM EST
   eventDateTime(event); // Sat, Aug 15, 2026 · 6:00 PM EST
   eventRange(event); // Sat, Aug 15 · 6:00 PM – 2:00 AM EST
   saleWindow(ticketType, event);
   isEventToday(event, now); // same calendar day at the venue
   ```

   Each takes `{ startsAt, endsAt, timeZone }` (or a sale window plus the
   zone). The label comes from `Intl`'s `timeZoneName: 'short'` for that date,
   never a stored string. Locale is fixed to `en-US`, so server and client
   render the same text.

5. **Two conversion functions are the only way across the boundary**:
   `toWallClock(instant, zone) → { date, time }` and
   `fromWallClock(date, time, zone) → Date`. `DateTimeField` uses both, so the
   read-back and the write stay a matched pair. `combineDateTime` and
   `formatTime` go. The `@date-fns/tz` README does not say what happens on a
   DST change day, so the package tests fix the behavior we accept, checked
   against `@date-fns/tz` 1.5.0. A time that does not exist because clocks jump
   forward (2:30 AM on 14 March 2027 in New York) moves an hour later, to 3:30
   AM EDT. A time that happens twice because clocks fall back (1:30 AM on
   1 November 2026) takes the first one, EDT.
6. **The zone comes from the venue, and there is no zone picker**
   (decided 2026-12-05). The zone belongs to the venue, so the only way to
   change it is to change the venue. The form shows it as a label under the
   times (a globe icon and `America/Jamaica`), so a wrong guess is visible. It
   fills from the venue's coordinates with
   `@photostructure/tz-lookup` (offline, 88 kB, last published November 2026),
   when the organizer picks a Places result. Jamaica, Trinidad and Tobago and
   the UK each have one zone, so the form sets those from `countryCode` and
   loads the lookup with a dynamic `import()` only for US and Canadian venues.
   Google's new Places API also returns the zone (`Place.timeZone`), but our
   form uses the legacy Autocomplete widget, which gives only
   `utc_offset_minutes`, and the field is billed at the Pro tier. The `tz-lookup` README warns that results are
   approximate: about 10% of inhabited points differ from the exact `geo-tz`,
   mostly near zone borders. That is fine for a value the organizer sees. A
   check of 16 venues across our five countries (Kingston,
   Montego Bay, Negril, Port of Spain, Tobago, London, Toronto, Montreal,
   Vancouver, New York, Brooklyn, Miami, Atlanta, Chicago, Houston, Los
   Angeles) returned the right zone for every one. With no Places result
   (an online event, or an address typed by hand) the zone is the organizer's
   browser zone.
7. **Moving the venue to a new zone keeps the wall clock** (ADR 0021 rule 2),
   and the server does the shifting. When `updateEvent` sees a new `timeZone`, it
   re-derives `startsAt` and `endsAt` from the wall-clock times the form sent,
   and moves every ticket type's `saleStartsAt` and `saleEndsAt` so each keeps
   its wall-clock time in the new zone, all in one transaction. Ticket types
   are saved one at a time through their own drawer, so the event form cannot
   do this itself. When the Event has sold tickets, the form warns before
   saving.
8. **Operational timestamps use `<LocalTime>`.** Order placed, refund issued,
   check-in, created and updated. They carry no label.
9. **Dashboard days are the viewer's days** (decided 2026-12-03). A sale is an
   operational timestamp, so "Today", "Yesterday" and each chart bar follow
   the zone of the person looking. This applies to the Organization dashboard
   and the per-Event overview alike, so the two never disagree. A Server
   Component cannot know the viewer's zone, so a small client component in
   the organizer layout writes it to a `tz` cookie from
   `Intl.DateTimeFormat().resolvedOptions().timeZone`. If the cookie was
   missing or differs, it calls `router.refresh()`. The server passes the
   cookie to `getDashboard` and `getEventOverview` as a `timeZone` argument,
   and ignores a value `Intl` rejects. The mobile app sends its device zone
   as the same tRPC input.

## Backfill

Existing moments are kept, not re-derived. An organizer who typed "7:00 PM"
in Kingston while sitting in Kingston stored the right moment, and that is the
usual case. Re-deriving would move it.

There is no hand-made list, which would miss any event created after it was
written. The backfill takes three steps across phases 1 and 2:

1. Phase 1's migration adds `timeZone` as nullable. From that deploy on, every
   create and update writes a zone, so no new row can be missed.
2. A one-off script beside `db:new` in `apps/web/scripts`,
   `pnpm --filter web db:backfill-time-zones`, fills every null row with the
   form's rule: a `countryCode` with one zone (`JM`, `TT`, `GB`); else
   `latitude`/`longitude` with `@photostructure/tz-lookup`; else
   `America/Jamaica`. It prints each row that got the default, so a person can
   check them. `--dry-run` prints without writing. Run it against production right
   after phase 1 deploys.
3. Phase 2's migration fills any row still null with the same `countryCode`
   and `America/Jamaica` rules in SQL, then sets `NOT NULL`. It must not be
   able to fail. Supabase Branching applies migrations to production on merge,
   and its docs say a failed migrate step is marked `DEAD`: later steps do not
   run and nothing rolls back. Vercel deploys the app code anyway, so a failed
   migration would leave production code expecting a column it lacks. Only
   rows that nobody saved after phase 1 shipped and that the script also
   missed can reach the SQL rule.

Between steps 1 and 3, pages that read an Event's zone use the script's rule
for a null one, so the edit form and the ticket type drawer write in the zone
the backfill will store.

`supabase/seed.sql` gains `"timeZone"` on every Event row in phase 1, with one
New York Event beside the Kingston ones.

## Where each surface lands

| Surface                                                      | Today                            | After                                         |
| ------------------------------------------------------------ | -------------------------------- | --------------------------------------------- |
| Ticket (`TicketDisplay.tsx`)                                 | device zone and locale           | `eventDateTime`                               |
| Event page (`EventDetailView.tsx`)                           | New York                         | `eventRange`                                  |
| Checkout sheet, success screen                               | device zone                      | `eventDateTime`                               |
| Confirmation email                                           | its own New York copy            | `eventRange`                                  |
| My orders (`orders/page.tsx`): time and "Today" badge        | New York date, UTC time, UTC day | `eventDateTime`, `isEventToday`               |
| Order page (`orders/[orderId]/page.tsx`)                     | New York for both                | event: `eventDateTime`; placed: `<LocalTime>` |
| `EventCard`: date and "Today"                                | New York date, device day        | `eventDate`, `isEventToday`                   |
| `PageThemePreview`                                           | New York                         | `eventRange`                                  |
| Organizer event lists, overview, platform list               | New York or UTC                  | `eventDate` / `eventDateTime`                 |
| Platform list status (`getPlatformEventsData.ts`)            | UTC day boundary                 | `isEventToday` and instant comparisons        |
| Ticket types table, sale window fields                       | New York, browser zone input     | `saleWindow`; input in Event zone             |
| `DateTimeField` earliest selectable day (`disabledBefore`)   | browser's today                  | today in the Event's zone                     |
| Organizer order times (`OrdersTable`, order page, dashboard) | New York                         | `<LocalTime>`                                 |
| Mobile event list and event screen (`apps/mobile`)           | device zone                      | `eventDate` / `eventDateTime`                 |

## Phases

Each phase is one PR and leaves the product working. Times are written in the
stored zone from the first PR that stores one, so no event is ever saved in
the browser's zone under a zone that says otherwise.

1. **Zone stored, form writes in it.** The nullable column, `seed.sql`, and
   the backfill script. `@troptix/datetime` with only the conversion
   functions and their tests. Contracts and the event write carry
   `timeZone`. A new event's zone fills from the venue or the browser and
   shows as text beside the times; on edit it shows but does not change yet.
   `DateTimeField` takes a `timeZone` prop and uses `toWallClock` /
   `fromWallClock`, and the event form and ticket type drawer pass the Event's
   zone. `combineDateTime` and `formatTime` are deleted.
2. **Moving the venue across zones.** The `NOT NULL` migration. Picking a
   venue on an existing event sets its zone, `updateEvent` shifts times and
   sale windows (decision 7), and the form warns when tickets are sold.
3. **Patron surfaces.** The formatters and `isEventToday`. Ticket, event page,
   checkout sheet, success screen, my orders, order page, `EventCard`,
   `PageThemePreview`, and the email. The email package depends on
   `@troptix/datetime` and drops its own formatter.
4. **Organizer surfaces.** Every organizer and platform row in the table
   above, including the platform status check. Order times move to
   `<LocalTime>`. The New York helpers in `dateUtils.ts` and the `date-fns-tz`
   dependency are deleted, so no caller can reach them.
5. **Mobile.** `apps/mobile` already reads live events through
   `trpc.organizer.event`. Its event list and event screen move to
   `@troptix/datetime`, so door staff see the ticket's time. The app runs on
   Hermes. Hermes's Intl docs list `Intl.DateTimeFormat`, but do not say
   whether `timeZone` or `timeZoneName` work, and the `@date-fns/tz` README
   says Hermes needs the Format.JS polyfills
   (`@formatjs/intl-datetimeformat` with `add-golden-tz`). The phase starts by
   checking labelled Kingston and New York times on an Android and an iOS
   device, and adds the polyfills if either is wrong.
6. **Dashboard days (#441).** The `tz` cookie and the `timeZone` argument
   (decision 9). `startOfUtcDay` and `addUtcDays` give way to start-of-day in
   that zone. `createdAt` holds UTC digits without a zone, so the SQL tags
   it as UTC, moves it to the viewer's clock, truncates, and turns the bucket
   back into a moment:
   `date_trunc(bucket, ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE tz) AT TIME ZONE tz`. Days of 23 and 25
   hours, at DST changes, get their own tests.

Separate from this plan and safe to ship at any time: **#454**, checkout
refusing a ticket type whose Event has ended. It is a missing check, not a
zone problem.

## Out of scope

- `apps/organizer` (the Expo 53 app), as in ADR 0021.
- A branded type that stops `format(event.startsAt)` from compiling. ADR 0021
  turned this down. Deleting the New York helpers in phase 4 leaves
  `@troptix/datetime` as the only easy path.
- Organizer or Patron zone preferences.

## Testing

- Unit tests in `@troptix/datetime`: round trip `fromWallClock` →
  `toWallClock` for every zone in `Intl.supportedValuesOf('timeZone')`, since
  tz-lookup can return any of them. Run it on a plain day and on both DST change
  days, and include half-hour zones such as `America/St_Johns`.
- Label tests with fixed dates, so they pass in any month: Jamaica in July
  reads `EST`, New York in July reads `EDT` and in January `EST`.
- `DateTimeField` test: with the browser in `Europe/London` and the Event in
  `America/Jamaica`, picking 7:00 PM stores `00:00Z` the next day, and the
  field reads 7:00 PM back.
- `updateEvent` test: moving a Kingston Event with two ticket types to
  `America/New_York` keeps every wall-clock time and moves every moment.
- E2E: run the suite with `TZ=Europe/London` once, and check the ticket, the
  event page and the success screen show the same text.
- Preview branch: the seed's New York Event shows `EDT` or `EST` depending on
  the season, beside the Kingston Events' `EST`. Seed dates follow `now()`, so
  the DST label itself is proved by the unit tests, not the preview.

## Open questions

1. **Label style.** `6:00 PM EST` follows the ADR. London reads `GMT+1` in
   summer because ICU has no short name for BST. Acceptable, or spell the
   zone city instead (`6:00 PM Kingston time`)?
