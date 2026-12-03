# 42. When to use a toast

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

The web app shows feedback in two ways: Sonner toasts, and error lines drawn next to the form. Nothing said which to use. Payouts and the refund dialog showed errors inline; the sign-in, event and profile forms sent them to a toast. Some toasts repeated what the screen already showed, such as a check-in toast for a row that had just changed. Others carried text the reader needed to keep, like a link to copy by hand, and vanished after four seconds. On mobile, toasts show at the top of the screen, far from a form's fields.

## Decision

- **Toast** to confirm an action whose result the user can't see: a dialog or drawer closed, or the app moved to another page. Keep it to a few words, with no "successfully" and no exclamation mark.
- **Inline** for any error tied to a form or field the user is looking at. Draw it under the field, or next to the submit button for a server error.
- **Neither** when the screen already shows the change, such as a row that updates or an icon that turns into a check.
- A toast that holds text the reader must act on stays until dismissed (`duration: Infinity`, `closeButton: true`).

## Consequences

- Errors sit where the user is looking, and stay until the next try.
- Fewer toasts, so the ones left carry news.
- An error with no form to sit next to, such as a failed check-in or publish, still uses a toast.
- Nothing enforces this; reviewers do.
