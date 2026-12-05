# 43. A scheduled job deletes stray Supabase branches

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

[ADR 0006](0006-hosted-branching-persistent-dev-branch.md) put every database
on Supabase Branching and accepted that each branch bills while it exists.
Nothing checked what existed. In November 2026 the bill showed two leaks:

- The standalone dev project that ADR 0006 retired in June was still running,
  at about $9 a month. Its only traffic was its own cron job calling a route
  removed months earlier.
- Preview branches billed 373 hours in the cycle. Supabase deletes a branch
  when its PR closes, but a schema PR can stay open for months, and a branch
  made by hand with `supabase branches create` stays until someone remembers
  to delete it.

Supabase does not let a project on a paid plan pause, so a database that is
not needed has to be deleted.

## Decision

A GitHub Actions workflow runs every six hours and compares what Supabase holds
with what should exist.

1. **It deletes preview branches more than 12 hours old.** A branch is kept
   only if it is prod, is dev, is persistent, or is under 12 hours old. An open
   PR does not keep its branch: a preview database is for checking a migration,
   which takes hours, and a PR that needs one again can have a new branch.
2. **It never deletes a project.** A project or persistent branch it does not
   expect fails the run and opens an issue. A project delete cannot be undone.
3. **It refuses to act on a branch list it does not recognise.** If the list
   lacks the dev branch with the expected name, ref and flags, the job stops
   before any delete.
4. **Its token is scoped.** It can read projects and manage development
   branches. It cannot change project settings, which is what deleting a
   project requires.
5. **The rules are a pure function with tests**, and the workflow runs those
   tests before each cleanup.

We chose deleting over an alert-only job with a read-only token. The
alert-only job cannot delete anything by mistake, but it leaves the cleanup to
a person, and a person forgetting is the fault this fixes.

## Consequences

- **Good:** No preview branch lives past 18 hours, so a branch costs at most
  about 25 cents. An unexpected project is reported within six hours, not found on
  an invoice months later.
- **Bad:** A schema PR open for more than 18 hours has no preview database until
  someone makes a new branch for it.
- **Trade-off:** This is the first workflow that holds a secret. The repo is
  public; the secret is not exposed to pull requests from forks, and only
  collaborators can start a manual run.
- **Bad:** The token can very likely delete the dev branch, so only the script
  protects it: three checks in the rules, one more before the delete call, and
  the tests. Losing dev would break previews and local development until it is
  recreated. It would not touch prod.
- A new persistent environment, or a recreated dev branch, needs a matching
  change to the rules. Until then the job fails and deletes nothing.

Setup and failure handling are in the
[runbook](../runbooks/supabase-cleanup.md).
