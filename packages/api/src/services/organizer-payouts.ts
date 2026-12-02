import type { PrismaClient, Prisma } from '@troptix/db';
import type { Actor } from '../trpc/context';
import type {
  CancelPayoutRequestInput,
  GetPayoutsInput,
  OrganizerPayoutRequest,
  OrganizerPayouts,
  PayoutSetupState,
  RequestPayoutInput,
} from '../contracts/payouts';
import {
  InvalidPayoutAmountError,
  NotFoundError,
  PayoutRequestPendingError,
  PayoutSetupIncompleteError,
  PayoutTermsNotAcceptedError,
  UnauthorizedError,
} from './_shared/errors';
import { ORGANIZER_EVENTS } from '../contracts/analytics';
import {
  recordOrganizerActivity,
  type ActivityOption,
} from './_shared/organizer-activity';
import { calculateFeesCents } from './_shared/fees';
import { toCents } from './_shared/organizerMapping';
import {
  releaseEarnings,
  resolvePayoutPolicy,
  type PayoutPolicy,
} from './_shared/payouts';
import { organizationInScope, resolveOrganizerScope } from './organizer-scope';
import { termsAccepted } from './payout-terms';

type Db = PrismaClient | Prisma.TransactionClient;

const ORG_PAYOUT_SELECT = {
  id: true,
  payoutMeetingAt: true,
  payoutBankLinkedAt: true,
  payoutTermsAcceptedAt: true,
  payoutTermsVersion: true,
  payoutReleaseAtSale: true,
  payoutHoldbackPercent: true,
  payoutHoldbackDays: true,
} as const;

interface EarnedRow {
  eventId: string;
  endsAt: Date;
  subtotalCents: bigint;
}

interface AbsorbedGroupRow {
  eventId: string;
  subtotal: number | null;
  quantity: bigint;
}

interface RefundedRow {
  eventId: string;
  amountCents: bigint;
}

interface Balances {
  salesCents: number;
  refundedCents: number;
  releasedCents: number;
  availableCents: number;
  pendingCents: number;
  paidOutCents: number;
  /** All earnings, released or not, minus open and paid requests. Not floored. */
  unpaidCents: number;
}

/**
 * The ledger read (ADR 0028). Absorbed fees are derived here, not stored:
 * checkout writes fees = 0 on a priced ticket exactly when the type absorbed
 * them, so a ticket's own stored (subtotal, fees) pair says which mode it
 * sold under. Classifying from the immutable ticket row — never the type's
 * current ticketingFees — means later fee-mode edits, price edits, and type
 * deletion cannot rewrite history.
 */
async function computeBalances(
  db: Db,
  organizationId: string,
  policy: PayoutPolicy,
  now: Date
): Promise<Balances> {
  const [earnedRows, absorbedGroups, refundedRows, requestSums] =
    await Promise.all([
      db.$queryRaw<EarnedRow[]>`
      SELECT e."id" AS "eventId",
             e."endsAt" AS "endsAt",
             SUM(COALESCE(o."subtotalCents", ROUND(o."subtotal" * 100)::int, 0))::bigint AS "subtotalCents"
      FROM "Orders" o
      JOIN "Events" e ON e."id" = o."eventId"
      WHERE o."status" = 'COMPLETED'
        AND e."organizationId" = ${organizationId}
        AND e."deletedAt" IS NULL
      GROUP BY e."id", e."endsAt"
    `,

      // fees = 0 on a priced ticket ⇔ sold under ABSORB_TICKET_FEES (a passed
      // fee is never 0 when subtotal > 0, and free tickets absorb nothing).
      db.$queryRaw<AbsorbedGroupRow[]>`
      SELECT t."eventId" AS "eventId",
             t."subtotal" AS "subtotal",
             COUNT(*)::bigint AS "quantity"
      FROM "Tickets" t
      JOIN "Orders" o ON o."id" = t."orderId"
      JOIN "Events" e ON e."id" = t."eventId"
      WHERE o."status" = 'COMPLETED'
        AND e."organizationId" = ${organizationId}
        AND e."deletedAt" IS NULL
        AND COALESCE(t."fees", 0) = 0
        AND t."subtotal" > 0
      GROUP BY t."eventId", t."subtotal"
    `,

      // PENDING counts: the tickets are claimed and the money is on its way back.
      db.$queryRaw<RefundedRow[]>`
      SELECT o."eventId" AS "eventId",
             SUM(r."amountCents")::bigint AS "amountCents"
      FROM "Refund" r
      JOIN "Orders" o ON o."id" = r."orderId"
      JOIN "Events" e ON e."id" = o."eventId"
      WHERE r."status" IN ('PENDING', 'SUCCEEDED')
        AND o."status" = 'COMPLETED'
        AND e."organizationId" = ${organizationId}
        AND e."deletedAt" IS NULL
      GROUP BY o."eventId"
    `,

      db.payoutRequest.groupBy({
        by: ['status'],
        where: { organizationId },
        _sum: { amountCents: true },
      }),
    ]);

  const absorbedByEvent = new Map<string, number>();
  for (const group of absorbedGroups) {
    const fee = calculateFeesCents(toCents(group.subtotal));
    const prior = absorbedByEvent.get(group.eventId) ?? 0;
    absorbedByEvent.set(group.eventId, prior + fee * Number(group.quantity));
  }

  const refundedByEvent = new Map(
    refundedRows.map((row) => [row.eventId, Number(row.amountCents)])
  );

  let salesCents = 0;
  let refundedCents = 0;
  let releasedCents = 0;
  let pendingCents = 0;
  for (const row of earnedRows) {
    // Clamped: a cheap absorb ticket type can derive a fee above its own
    // subtotal, and one event's deficit must not drain the others' earnings.
    // Refunds subtract after the clamp and are not clamped: a returned fee or
    // a refund after payout is a real debt that later earnings pay off.
    const sales = Math.max(
      0,
      Number(row.subtotalCents) - (absorbedByEvent.get(row.eventId) ?? 0)
    );
    const refunded = refundedByEvent.get(row.eventId) ?? 0;
    salesCents += sales;
    refundedCents += refunded;
    const earned = sales - refunded;
    if (earned < 0) {
      releasedCents += earned;
      continue;
    }
    const split = releaseEarnings(earned, row.endsAt, policy, now);
    releasedCents += split.releasedCents;
    pendingCents += split.pendingCents;
  }

  const sumFor = (status: 'REQUESTED' | 'PAID') =>
    requestSums.find((row) => row.status === status)?._sum.amountCents ?? 0;
  const paidOutCents = sumFor('PAID');
  const requestedCents = sumFor('REQUESTED');

  return {
    salesCents,
    refundedCents,
    releasedCents,
    // Floored: released can shrink after money moved (an event soft-deleted,
    // a policy tightened) — show $0 and block requests, never a negative.
    availableCents: Math.max(0, releasedCents - requestedCents - paidOutCents),
    pendingCents,
    paidOutCents,
    unpaidCents: releasedCents + pendingCents - requestedCents - paidOutCents,
  };
}

/**
 * Serializes every writer that spends an Organization's earnings — refunds
 * and payout requests — so two cannot both pass the balance check. Call
 * first inside the transaction.
 */
export async function lockOrganizationLedger(
  tx: Prisma.TransactionClient,
  organizationId: string
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
}

export async function unpaidEarningsCents(
  db: Db,
  organizationId: string,
  now: Date
): Promise<number> {
  const org = await db.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: ORG_PAYOUT_SELECT,
  });
  const balances = await computeBalances(
    db,
    organizationId,
    resolvePayoutPolicy(org),
    now
  );
  return balances.unpaidCents;
}

export function toSetupState(org: {
  payoutMeetingAt: Date | null;
  payoutBankLinkedAt: Date | null;
  payoutTermsAcceptedAt: Date | null;
  payoutTermsVersion: string | null;
}): PayoutSetupState {
  const meetingDone = org.payoutMeetingAt !== null;
  const bankLinked = org.payoutBankLinkedAt !== null;
  const terms = termsAccepted(org);
  return {
    meetingDone,
    bankLinked,
    termsAccepted: terms,
    termsAcceptedAt: org.payoutTermsAcceptedAt?.toISOString() ?? null,
    complete: meetingDone && bankLinked && terms,
  };
}

export function toRequestDto(request: {
  id: string;
  createdAt: Date;
  status: OrganizerPayoutRequest['status'];
  amountCents: number;
  note: string | null;
  resolvedAt: Date | null;
  rail: OrganizerPayoutRequest['rail'];
  reference: string | null;
  adminNote: string | null;
}): OrganizerPayoutRequest {
  return {
    id: request.id,
    createdAt: request.createdAt.toISOString(),
    status: request.status,
    amountCents: request.amountCents,
    note: request.note,
    resolvedAt: request.resolvedAt?.toISOString() ?? null,
    rail: request.rail,
    reference: request.reference,
    adminNote: request.adminNote,
  };
}

export async function getPayouts(
  prisma: PrismaClient,
  actor: Actor,
  input: GetPayoutsInput = {},
  now: Date = new Date()
): Promise<OrganizerPayouts> {
  const scope = await resolveOrganizerScope(
    prisma,
    actor,
    input.viewAsOrganizerUserId
  );

  const org = await prisma.organization.findFirst({
    where: organizationInScope(scope),
    select: ORG_PAYOUT_SELECT,
  });

  if (!org) {
    return {
      salesCents: 0,
      refundedCents: 0,
      availableCents: 0,
      pendingCents: 0,
      paidOutCents: 0,
      setup: {
        meetingDone: false,
        bankLinked: false,
        termsAccepted: false,
        termsAcceptedAt: null,
        complete: false,
      },
      policy: resolvePayoutPolicy({
        payoutReleaseAtSale: false,
        payoutHoldbackPercent: null,
        payoutHoldbackDays: null,
      }),
      requests: [],
    };
  }

  const policy = resolvePayoutPolicy(org);
  const [balances, requests] = await Promise.all([
    computeBalances(prisma, org.id, policy, now),
    prisma.payoutRequest.findMany({
      where: { organizationId: org.id },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  return {
    salesCents: balances.salesCents,
    refundedCents: balances.refundedCents,
    availableCents: balances.availableCents,
    pendingCents: balances.pendingCents,
    paidOutCents: balances.paidOutCents,
    setup: toSetupState(org),
    policy,
    requests: requests.map(toRequestDto),
  };
}

/**
 * Owner-only (Owner = "members and money"); never accepts a View-as target.
 * The one-open-request invariant is the partial unique index (one REQUESTED
 * row per organizationId); the ledger lock keeps a refund from spending the
 * same earnings while the request is checked.
 * A no-org user gets PayoutSetupIncompleteError — no Organization certainly
 * means setup never happened, and the message points at the fix.
 */
export async function requestPayout(
  prisma: PrismaClient,
  actor: Actor,
  input: RequestPayoutInput,
  now: Date = new Date(),
  options: ActivityOption = {}
): Promise<OrganizerPayoutRequest> {
  if (actor.kind !== 'user') {
    throw new UnauthorizedError('Sign in to request a payout');
  }

  const scope = await resolveOrganizerScope(prisma, actor);
  const org = await prisma.organization.findFirst({
    where: organizationInScope(scope),
    select: ORG_PAYOUT_SELECT,
  });
  if (!org) throw new PayoutSetupIncompleteError();
  const setup = toSetupState(org);
  if (!setup.meetingDone || !setup.bankLinked) {
    throw new PayoutSetupIncompleteError();
  }
  if (!setup.termsAccepted) throw new PayoutTermsNotAcceptedError();

  try {
    const { created, availableCents } = await prisma.$transaction(
      async (tx) => {
        await lockOrganizationLedger(tx, org.id);
        const open = await tx.payoutRequest.count({
          where: { organizationId: org.id, status: 'REQUESTED' },
        });
        if (open > 0) {
          throw new PayoutRequestPendingError();
        }

        const balances = await computeBalances(
          tx,
          org.id,
          resolvePayoutPolicy(org),
          now
        );
        if (
          input.amountCents <= 0 ||
          input.amountCents > balances.availableCents
        ) {
          throw new InvalidPayoutAmountError(
            'Requested amount exceeds the available balance'
          );
        }

        const created = await tx.payoutRequest.create({
          data: {
            organizationId: org.id,
            requestedByUserId: actor.userId,
            amountCents: input.amountCents,
            note: input.note?.trim() || null,
          },
        });
        return { created, availableCents: balances.availableCents };
      }
    );
    await recordOrganizerActivity(options.activity, actor, scope, {
      action: ORGANIZER_EVENTS.payoutRequested,
      details: {
        payout_request_id: created.id,
        amount_cents: created.amountCents,
        available_cents: availableCents,
      },
    });
    return toRequestDto(created);
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') {
      throw new PayoutRequestPendingError();
    }
    throw err;
  }
}

export async function cancelPayoutRequest(
  prisma: PrismaClient,
  actor: Actor,
  input: CancelPayoutRequestInput,
  options: ActivityOption = {}
): Promise<void> {
  if (actor.kind !== 'user') {
    throw new UnauthorizedError('Sign in to cancel a payout request');
  }

  const scope = await resolveOrganizerScope(prisma, actor);
  const updated = await prisma.payoutRequest.updateMany({
    where: {
      id: input.id,
      status: 'REQUESTED',
      organization: organizationInScope(scope),
    },
    data: { status: 'CANCELLED' },
  });

  if (updated.count === 0) {
    throw new NotFoundError('No open payout request to cancel');
  }
  await recordOrganizerActivity(options.activity, actor, scope, {
    action: ORGANIZER_EVENTS.payoutRequestCancelled,
    details: { payout_request_id: input.id },
  });
}
