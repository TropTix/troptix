# Runbook: the scheduled Supabase cleanup

`.github/workflows/supabase-cleanup.yml` runs every six hours
([ADR 0041](../adr/0041-a-scheduled-job-deletes-stray-supabase-branches.md)).
It deletes preview branches more than 12 hours old and tells you about
anything else that bills.

## What it keeps and what it deletes

The rules live in `.github/scripts/supabase-cleanup-plan.ts`, with tests
beside them. A branch is kept if any of these is true:

| Branch                              | Why it is kept               |
| ----------------------------------- | ---------------------------- |
| The default branch, or the prod ref | Production                   |
| Named `dev`, or the dev ref         | The persistent dev branch    |
| Any other persistent branch         | Kept, and an alert is raised |
| Already scheduled for deletion      | Supabase is removing it      |
| Created less than 12 hours ago      | Someone is still using it    |

Every other branch is deleted, whether or not its PR is still open. The job
runs every six hours, so a branch lives between 12 and 18 hours.

A deleted branch held only `supabase/seed.sql` data. To get one back for a PR
that is still open, run `supabase branches create`; the new branch gets its
own 12 hours.

The job never deletes a project. It stops without deleting anything if the
branch list does not hold a persistent, non-default branch named `dev` with
the dev ref.

## Set it up

1. Create a personal access token at
   <https://supabase.com/dashboard/account/tokens>. This is an account token,
   not one of a project's API keys. Limit it to the TropTix organization and
   grant only:

   | Permission              | Access level   | Used for                            |
   | ----------------------- | -------------- | ----------------------------------- |
   | Projects (account-wide) | Read only      | Listing projects                    |
   | Development branches    | Read and write | Listing branches and deleting stray |

   Leave every other permission off. **Project settings** at Read and write is
   what deleting a project needs. A scoped token starts with `sbp_fc`; one
   marked **Legacy** carries everything your account can do, so do not use it.
   Supabase lists what each permission covers in its
   [access token guide](https://supabase.com/docs/guides/platform/personal-access-tokens).

2. Store it as a repository secret. The command prompts for the value:

   ```bash
   gh secret set SUPABASE_ACCESS_TOKEN
   ```

3. Run the workflow by hand from the Actions tab with **dry_run** ticked, and
   read the summary. Check that prod and dev show as kept before you let the
   schedule run. If the run fails with a `401` or `403`, the token lacks a
   permission; add **Production branches** at Read only, which cannot delete
   anything, and try again.

Until the secret exists, each scheduled run fails with
`SUPABASE_ACCESS_TOKEN is not set`.

## When the run fails

| Failure                                        | What to do                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| An issue named "Unexpected Supabase resources" | Delete the project or branch it names in the dashboard, or add it to the rules on purpose         |
| `returned 401`                                 | The token expired or was revoked. Create a new one and set the secret again                       |
| "does not hold the expected dev branch"        | The dev branch was renamed or recreated. Update `devRef` in `.github/scripts/supabase-cleanup.ts` |
| A failed test                                  | Someone changed the rules. Nothing was deleted; fix the rules or the test                         |

An alert fails every run until it is dealt with, so expect a failure email
every six hours while the issue is open.

## If the dev branch is recreated

A new dev branch gets a new ref. Update `devRef` in
`.github/scripts/supabase-cleanup.ts` in the same change that updates the
Vercel Preview env vars, or the job will stop on its next run.
