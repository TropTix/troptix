import { notFound, redirect } from 'next/navigation';
import {
  currentPayoutTerms,
  getConnectSetup,
  getPayouts,
} from '@troptix/api/server';
import { connectReturnOutcomeSchema, FeatureFlag } from '@troptix/api';
import { AlertTriangle, Banknote, Clock, Wallet } from 'lucide-react';
import { isFlagEnabled } from '@/server/lib/featureFlags';
import { getServerUser } from '@/server/authUser';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { formatCents } from '@/lib/dateUtils';
import { userToActor } from '@/server/actor';
import prisma from '@/server/prisma';
import { ConnectReturnBanner } from './_components/ConnectReturnBanner';
import { OpenRequestCard } from './_components/OpenRequestCard';
import { PayoutSettings } from './_components/PayoutSettings';
import { parsePayoutTab, PayoutsTabs } from './_components/PayoutsTabs';
import { RequestPayoutCard } from './_components/RequestPayoutCard';
import { RequestPayoutDialog } from './_components/RequestPayoutDialog';
import { RequestsTable } from './_components/RequestsTable';
import { SetupChecklistCard } from './_components/SetupChecklistCard';
import { StripeActionButton } from './_components/StripeActionButton';

export default async function OrganizerPayoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string; stripe?: string; tab?: string }>;
}) {
  const user = await getServerUser();
  if (!user) {
    redirect('/auth/signin');
  }
  // Email included so the staff release condition matches without PostHog
  // having seen this user before.
  const flagUser = { id: user.uid, email: user.email };
  const [payoutsEnabled, connectEnabled] = await Promise.all([
    isFlagEnabled(FeatureFlag.ORGANIZER_PAYOUTS, flagUser),
    isFlagEnabled(FeatureFlag.STRIPE_CONNECT_ONBOARDING, flagUser),
  ]);
  if (!payoutsEnabled) {
    notFound();
  }
  const actor = userToActor(user);

  const { viewAs, stripe: stripeParam, tab: tabParam } = await searchParams;
  const tab = parsePayoutTab(tabParam);

  // Writes never take a View-as target (the seam's rule), so the write
  // controls disappear when viewing another organizer — they would act on the
  // viewer's own organization, not the one on screen.
  const readOnly =
    Boolean(viewAs) && (actor.kind !== 'user' || viewAs !== actor.userId);

  const [payouts, connect] = await Promise.all([
    getPayouts(prisma, actor, { viewAsOrganizerUserId: viewAs }),
    connectEnabled
      ? getConnectSetup(prisma, actor, { viewAsOrganizerUserId: viewAs })
      : Promise.resolve(null),
  ]);
  const { policy, setup } = payouts;
  const terms = currentPayoutTerms();
  const returnOutcome = connectReturnOutcomeSchema.safeParse(stripeParam);

  const holdbackLine = policy.releaseAtSale
    ? `Earnings are available as tickets sell; ${policy.holdbackPercent}% is held until ${policy.holdbackDays} days after each event ends.`
    : `Earnings become available when an event ends; ${policy.holdbackPercent}% is held for ${policy.holdbackDays} more days.`;

  const openRequest = payouts.requests.find(
    (request) => request.status === 'REQUESTED'
  );
  const canRequest =
    !readOnly && setup.complete && !openRequest && payouts.availableCents > 0;

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <h1 className="text-3xl font-bold tracking-tight">Payouts</h1>
        <PayoutsTabs
          active={tab}
          openRequests={openRequest ? 1 : 0}
          viewAs={viewAs}
        />
      </div>

      {connect && returnOutcome.success && (
        <ConnectReturnBanner outcome={returnOutcome.data} />
      )}

      {tab === 'overview' && (
        <>
          {!setup.complete && (
            <SetupChecklistCard
              setup={setup}
              connect={connect}
              terms={terms}
              readOnly={readOnly}
            />
          )}

          <section className="grid gap-4 sm:grid-cols-3">
            <StatCard
              label="Available"
              value={formatCents(payouts.availableCents)}
              hint={
                openRequest
                  ? `${formatCents(openRequest.amountCents)} is in an open request`
                  : 'Ready to request now'
              }
              icon={<Wallet className="h-5 w-5 text-muted-foreground" />}
            />
            <StatCard
              label="Pending"
              value={formatCents(payouts.pendingCents)}
              hint={holdbackLine}
              icon={<Clock className="h-5 w-5 text-muted-foreground" />}
            />
            <StatCard
              label="Paid out"
              value={formatCents(payouts.paidOutCents)}
              hint="All time"
              icon={<Banknote className="h-5 w-5 text-muted-foreground" />}
            />
          </section>

          {payouts.refundedCents > 0 && (
            <EarningsBreakdown
              salesCents={payouts.salesCents}
              refundedCents={payouts.refundedCents}
            />
          )}

          {!readOnly &&
            setup.complete &&
            connect?.state === 'needs_updates' && (
              <Alert variant="warning">
                <AlertTriangle />
                <AlertTitle>Stripe needs updated information</AlertTitle>
                <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                  <span>
                    You can still request a payout, but we can&apos;t send it
                    until Stripe is satisfied.
                  </span>
                  <StripeActionButton action="onboarding" size="sm">
                    Update with Stripe
                  </StripeActionButton>
                </AlertDescription>
              </Alert>
            )}

          <RequestPayoutCard
            availableCents={payouts.availableCents}
            setupComplete={setup.complete}
            hasOpenRequest={Boolean(openRequest)}
            holdbackLine={holdbackLine}
            action={
              !readOnly && (
                <RequestPayoutDialog
                  availableCents={payouts.availableCents}
                  disabled={!canRequest}
                />
              )
            }
          />
        </>
      )}

      {tab === 'requests' && (
        <>
          {openRequest && (
            <OpenRequestCard request={openRequest} readOnly={readOnly} />
          )}
          <RequestsTable
            requests={payouts.requests}
            readOnly={readOnly}
            viaStripe={connect?.state === 'active'}
            action={
              !readOnly && (
                <RequestPayoutDialog
                  availableCents={payouts.availableCents}
                  disabled={!canRequest}
                  size="sm"
                />
              )
            }
          />
        </>
      )}

      {tab === 'settings' && (
        <PayoutSettings
          setup={setup}
          connect={connect}
          terms={terms}
          readOnly={readOnly}
          holdbackLine={holdbackLine}
        />
      )}
    </div>
  );
}

function EarningsBreakdown({
  salesCents,
  refundedCents,
}: {
  salesCents: number;
  refundedCents: number;
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">How your earnings add up</CardTitle>
        <CardDescription>All events, before payouts</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="flex justify-between">
          <span>Ticket sales, after absorbed fees</span>
          <span className="tabular-nums">{formatCents(salesCents)}</span>
        </div>
        <div className="flex justify-between text-destructive">
          <span>Refunds</span>
          <span className="tabular-nums">−{formatCents(refundedCents)}</span>
        </div>
        <Separator />
        <div className="flex justify-between font-semibold">
          <span>Earned</span>
          <span className="tabular-nums">
            {formatCents(salesCents - refundedCents)}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function StatCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string;
  hint: string;
  icon: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 pb-2">
        <div>
          <CardDescription>{label}</CardDescription>
          <CardTitle className="text-3xl">{value}</CardTitle>
        </div>
        <span className="shrink-0">{icon}</span>
      </CardHeader>
      <CardContent>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}
