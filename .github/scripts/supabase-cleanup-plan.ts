export type Branch = {
  name: string;
  project_ref: string;
  is_default: boolean;
  persistent: boolean;
  created_at: string;
  git_branch?: string | null;
  pr_number?: number | null;
  deletion_scheduled_at?: string | null;
};

export type Project = {
  ref: string;
  name: string;
  organization_slug: string;
  status: string;
};

export type OpenPr = { number: number; headRefName: string };

export type Config = { prodRef: string; devRef: string; orgSlug: string };

export type Plan = {
  toDelete: Branch[];
  kept: { branch: Branch; reason: string }[];
  alerts: string[];
};

const GRACE_MS = 24 * 60 * 60 * 1000;

export function planCleanup(input: {
  branches: Branch[];
  projects: Project[];
  openPrs: OpenPr[];
  now: Date;
  config: Config;
}): Plan {
  const { branches, projects, openPrs, now, config } = input;

  // Proof that the response has the shape these rules assume. Without it a
  // changed API could make every branch look deletable.
  const dev = branches.find((b) => b.project_ref === config.devRef);
  if (!dev || dev.name !== 'dev' || !dev.persistent || dev.is_default) {
    throw new Error(
      'The branch list does not hold the expected dev branch. Refusing to delete anything.'
    );
  }

  const openNumbers = new Set(openPrs.map((pr) => pr.number));
  const openHeads = new Set(openPrs.map((pr) => pr.headRefName));

  const keepReason = (b: Branch): string | null => {
    if (b.is_default || b.project_ref === config.prodRef) return 'production';
    if (b.project_ref === config.devRef || b.name === 'dev') return 'dev';
    if (b.persistent) return 'persistent';
    if (b.deletion_scheduled_at) return 'already scheduled for deletion';
    if (b.pr_number != null && openNumbers.has(b.pr_number)) return 'open PR';
    if (b.git_branch != null && openHeads.has(b.git_branch)) return 'open PR';
    // Written so that an unreadable date keeps the branch.
    if (!(now.getTime() - Date.parse(b.created_at) >= GRACE_MS)) {
      return 'created in the last 24 hours';
    }
    return null;
  };

  const plan: Plan = { toDelete: [], kept: [], alerts: [] };

  for (const branch of branches) {
    const reason = keepReason(branch);
    if (reason === null) {
      plan.toDelete.push(branch);
      continue;
    }
    plan.kept.push({ branch, reason });
    if (reason === 'persistent') {
      plan.alerts.push(
        `Persistent branch \`${branch.name}\` (\`${branch.project_ref}\`) is not prod or dev. It bills every hour until someone deletes it.`
      );
    }
  }

  const known = new Set([
    config.prodRef,
    ...branches.map((b) => b.project_ref),
  ]);
  for (const project of projects) {
    if (project.organization_slug !== config.orgSlug) continue;
    if (known.has(project.ref)) continue;
    plan.alerts.push(
      `Project \`${project.name}\` (\`${project.ref}\`, ${project.status}) is not prod or one of its branches.`
    );
  }

  return plan;
}
