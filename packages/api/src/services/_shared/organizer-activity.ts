import type {
  FieldChanges,
  OrganizerActivity,
  OrganizerActivityLog,
} from '../../contracts/analytics';
import type { Actor } from '../../trpc/context';
import type { OrganizerScope } from '../organizer-scope';

export type ActivityOption = { activity?: OrganizerActivityLog };

type Activity = Omit<
  OrganizerActivity,
  'actorUserId' | 'organizerUserId' | 'organizationId'
>;

/** For writes with no View-as: the actor is the organizer, or a Platform Owner acting as themself. */
export function recordActorActivity(
  log: OrganizerActivityLog | undefined,
  actor: Actor,
  organizationId: string | null,
  activity: Activity
): Promise<void> {
  if (actor.kind !== 'user') return Promise.resolve();
  return recordOrganizerActivity(
    log,
    actor,
    { userId: actor.userId, organizationId },
    activity
  );
}

export async function recordOrganizerActivity(
  log: OrganizerActivityLog | undefined,
  actor: Actor,
  scope: OrganizerScope,
  activity: Activity
): Promise<void> {
  if (!log || actor.kind !== 'user') return;
  try {
    await log.record({
      actorUserId: actor.userId,
      organizerUserId: scope.userId,
      organizationId: scope.organizationId,
      ...activity,
    });
  } catch {
    // Swallow — a failed capture must not fail the organizer's write.
  }
}

/** Fields of `after` whose value differs from `before`; `undefined` means "not written". */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>
): FieldChanges {
  const changes: FieldChanges = {};
  for (const [field, to] of Object.entries(after)) {
    if (to === undefined) continue;
    const from = before[field];
    if (comparable(from) !== comparable(to)) {
      changes[field] = { from: compact(from ?? null), to: compact(to ?? null) };
    }
  }
  return changes;
}

export function compactValues(
  values: Record<string, unknown>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([field, value]) => [field, compact(value)])
  );
}

const LONG_TEXT = 200;

// A description can run to thousands of characters; its length says enough.
function compact(value: unknown): unknown {
  return typeof value === 'string' && value.length > LONG_TEXT
    ? `[text, ${value.length} characters]`
    : value;
}

// Keys are sorted because jsonb does not keep the order a value was written in.
function comparable(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, nested) =>
    nested && typeof nested === 'object' && !Array.isArray(nested)
      ? Object.fromEntries(
          Object.entries(nested).sort(([a], [b]) => (a < b ? -1 : 1))
        )
      : nested
  );
}
