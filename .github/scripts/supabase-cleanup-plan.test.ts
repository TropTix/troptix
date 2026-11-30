import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  planCleanup,
  type Branch,
  type OpenPr,
  type Project,
} from './supabase-cleanup-plan.ts';

const config = { prodRef: 'prodref', devRef: 'devref', orgSlug: 'org' };
const now = new Date('2026-11-30T12:00:00Z');
const OLD = '2026-11-01T00:00:00Z';

const branch = (overrides: Partial<Branch>): Branch => ({
  name: 'feature',
  project_ref: 'featureref',
  is_default: false,
  persistent: false,
  created_at: OLD,
  ...overrides,
});

const main = branch({ name: 'main', project_ref: 'prodref', is_default: true });
const dev = branch({ name: 'dev', project_ref: 'devref', persistent: true });

const plan = (
  extra: Branch[],
  openPrs: OpenPr[] = [],
  projects: Project[] = []
) =>
  planCleanup({
    branches: [main, dev, ...extra],
    projects,
    openPrs,
    now,
    config,
  });

const deleted = (result: ReturnType<typeof plan>) =>
  result.toDelete.map((b) => b.project_ref);

test('keeps prod and dev when nothing else exists', () => {
  const result = plan([]);
  assert.deepEqual(deleted(result), []);
  assert.deepEqual(
    result.kept.map((k) => k.reason),
    ['production', 'dev']
  );
  assert.deepEqual(result.alerts, []);
});

test('deletes an old branch with no open PR', () => {
  assert.deepEqual(deleted(plan([branch({})])), ['featureref']);
});

test('deletes a branch whose PR has closed', () => {
  const stale = branch({ pr_number: 12, git_branch: 'old-work' });
  assert.deepEqual(deleted(plan([stale], [{ number: 99, headRefName: 'x' }])), [
    'featureref',
  ]);
});

test('keeps a branch whose PR number is open', () => {
  const open = branch({ pr_number: 12 });
  assert.deepEqual(
    deleted(plan([open], [{ number: 12, headRefName: 'x' }])),
    []
  );
});

test('keeps a branch whose git branch has an open PR', () => {
  const open = branch({ git_branch: 'my-work' });
  assert.deepEqual(
    deleted(plan([open], [{ number: 1, headRefName: 'my-work' }])),
    []
  );
});

test('keeps a branch made in the last 24 hours', () => {
  const fresh = branch({ created_at: '2026-11-30T00:00:00Z' });
  assert.deepEqual(deleted(plan([fresh])), []);
});

test('keeps a branch whose creation date cannot be read', () => {
  assert.deepEqual(deleted(plan([branch({ created_at: 'nonsense' })])), []);
});

test('keeps a branch already scheduled for deletion', () => {
  const scheduled = branch({ deletion_scheduled_at: '2026-11-30T11:30:00Z' });
  assert.deepEqual(deleted(plan([scheduled])), []);
});

test('keeps an unknown persistent branch and raises an alert', () => {
  const result = plan([branch({ name: 'staging', persistent: true })]);
  assert.deepEqual(deleted(result), []);
  assert.equal(result.alerts.length, 1);
  assert.match(result.alerts[0], /staging/);
});

test('never deletes anything carrying the prod ref', () => {
  const odd = branch({ name: 'odd', project_ref: 'prodref' });
  assert.deepEqual(deleted(plan([odd])), []);
});

test('never deletes the default branch, whatever its ref', () => {
  const odd = branch({ name: 'odd', project_ref: 'other', is_default: true });
  assert.deepEqual(deleted(plan([odd])), []);
});

test('never deletes a branch named dev', () => {
  const twin = branch({ name: 'dev', project_ref: 'otherdev' });
  assert.deepEqual(deleted(plan([twin])), []);
});

for (const [label, broken] of [
  ['is missing', []],
  ['has another name', [{ ...dev, name: 'renamed' }]],
  ['is not persistent', [{ ...dev, persistent: false }]],
  ['is the default branch', [{ ...dev, is_default: true }]],
] as const) {
  test(`refuses to plan when the dev branch ${label}`, () => {
    assert.throws(
      () =>
        planCleanup({
          branches: [main, ...broken, branch({})],
          projects: [],
          openPrs: [],
          now,
          config,
        }),
      /Refusing to delete/
    );
  });
}

test('raises an alert for a project that is not prod or a branch', () => {
  const projects: Project[] = [
    {
      ref: 'prodref',
      name: 'TropTix',
      organization_slug: 'org',
      status: 'ACTIVE_HEALTHY',
    },
    {
      ref: 'devref',
      name: 'dev',
      organization_slug: 'org',
      status: 'ACTIVE_HEALTHY',
    },
    {
      ref: 'strayref',
      name: 'TropTix Dev',
      organization_slug: 'org',
      status: 'ACTIVE_HEALTHY',
    },
    {
      ref: 'elsewhere',
      name: 'Side project',
      organization_slug: 'other-org',
      status: 'ACTIVE_HEALTHY',
    },
  ];
  const result = plan([], [], projects);
  assert.equal(result.alerts.length, 1);
  assert.match(result.alerts[0], /TropTix Dev/);
  assert.deepEqual(deleted(result), []);
});
