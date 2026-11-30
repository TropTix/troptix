import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import {
  planCleanup,
  type Branch,
  type OpenPr,
  type Project,
} from './supabase-cleanup-plan.ts';

const config = {
  prodRef: 'mxcttyliflmqpyweisnh',
  devRef: 'gkebmzgwzpfwatwiqvrl',
  orgSlug: 'oidowpamcstknctzkfuz',
};
const API = 'https://api.supabase.com/v1';
const ISSUE_TITLE = 'Unexpected Supabase resources are billing';
const RUNBOOK = 'docs/runbooks/supabase-cleanup.md';

const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!token) {
  throw new Error(`SUPABASE_ACCESS_TOKEN is not set. See ${RUNBOOK}.`);
}
// Anything but an explicit "false" is a dry run.
const dryRun = process.env.DRY_RUN !== 'false';

async function supabase(path: string, method = 'GET') {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(
      `${method} ${path} returned ${response.status}: ${await response.text()}`
    );
  }
  return response.json();
}

const gh = (...args: string[]) =>
  execFileSync('gh', args, { encoding: 'utf8' });

const branches: Branch[] = await supabase(
  `/projects/${config.prodRef}/branches`
);
const projects: Project[] = await supabase('/projects');
const openPrs: OpenPr[] = JSON.parse(
  gh(
    'pr',
    'list',
    '--state',
    'open',
    '--limit',
    '1000',
    '--json',
    'number,headRefName'
  )
);

const plan = planCleanup({
  branches,
  projects,
  openPrs,
  now: new Date(),
  config,
});

for (const branch of plan.toDelete) {
  if ([config.prodRef, config.devRef].includes(branch.project_ref)) {
    throw new Error(`Refusing to delete ${branch.project_ref}.`);
  }
  if (!dryRun) await supabase(`/branches/${branch.project_ref}`, 'DELETE');
}

const summary = [
  `## Supabase cleanup${dryRun ? ' (dry run, nothing deleted)' : ''}`,
  '',
  '| Branch | Ref | Result |',
  '| --- | --- | --- |',
  ...plan.kept.map(
    ({ branch, reason }) =>
      `| ${branch.name} | ${branch.project_ref} | Kept: ${reason} |`
  ),
  ...plan.toDelete.map(
    (branch) =>
      `| ${branch.name} | ${branch.project_ref} | ${dryRun ? 'Would delete' : 'Deleted'} |`
  ),
  '',
  ...plan.alerts.map((alert) => `- ${alert}`),
].join('\n');

console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
}

if (plan.alerts.length > 0) {
  if (!dryRun) {
    const open = JSON.parse(
      gh(
        'issue',
        'list',
        '--state',
        'open',
        '--search',
        `in:title "${ISSUE_TITLE}"`,
        '--json',
        'number'
      )
    );
    if (open.length === 0) {
      gh(
        'issue',
        'create',
        '--title',
        ISSUE_TITLE,
        '--body',
        [
          'The daily Supabase cleanup found resources it does not expect:',
          '',
          ...plan.alerts.map((alert) => `- ${alert}`),
          '',
          `The job never deletes these itself. See \`${RUNBOOK}\`.`,
        ].join('\n')
      );
    }
  }
  process.exitCode = 1;
}
