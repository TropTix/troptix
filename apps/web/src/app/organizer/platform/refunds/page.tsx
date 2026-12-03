import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ExternalLink, Shield } from 'lucide-react';
import { listPlatformRefunds } from '@troptix/api/server';
import {
  FeatureFlag,
  platformRefundFilterSchema,
  type PlatformRefundFilter,
} from '@troptix/api';

import { LocalTime } from '@/components/LocalTime';
import { RefundStatusBadge } from '@/components/RefundStatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatCents } from '@/lib/dateUtils';
import { formatOrderNumber } from '@/lib/utils';
import { getUserFromIdTokenCookie } from '@/server/authUser';
import { isFlagEnabled } from '@/server/lib/featureFlags';
import { userToActor } from '@/server/actor';
import prisma from '@/server/prisma';

const FILTERS: { key: PlatformRefundFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'FAILED', label: 'Failed' },
];

export default async function PlatformRefundsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const user = await getUserFromIdTokenCookie();
  if (!user) {
    redirect('/auth/signin');
  }
  if (
    !user.isPlatformOwner ||
    !(await isFlagEnabled(FeatureFlag.REFUNDS, {
      id: user.uid,
      email: user.email,
    }))
  ) {
    notFound();
  }

  const { status } = await searchParams;
  const filter = platformRefundFilterSchema.catch('all').parse(status);
  const { rows, last30Days } = await listPlatformRefunds(
    prisma,
    userToActor(user),
    filter
  );

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Shield className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Platform Refunds
            </h1>
            <p className="text-muted-foreground">
              Every refund across all organizations
            </p>
          </div>
        </div>
        <Badge variant="secondary" className="text-sm">
          Platform Admin
        </Badge>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center gap-x-10 gap-y-3 text-sm">
          <Stat
            label="Refunded, last 30 days"
            value={formatCents(last30Days.amountCents)}
          />
          <p className="text-muted-foreground">
            {last30Days.count} {last30Days.count === 1 ? 'refund' : 'refunds'}{' '}
            across {last30Days.organizationCount}{' '}
            {last30Days.organizationCount === 1
              ? 'organization'
              : 'organizations'}
            , not counting failed ones. To refund an order, open it and use
            Refund tickets.
          </p>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Button
            key={f.key}
            asChild
            size="sm"
            variant={filter === f.key ? 'default' : 'outline'}
          >
            <Link
              href={
                f.key === 'all'
                  ? '/organizer/platform/refunds'
                  : `/organizer/platform/refunds?status=${f.key}`
              }
            >
              {f.label}
            </Link>
          </Button>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No refunds yet.
        </p>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Organization · event</TableHead>
                <TableHead>Order</TableHead>
                <TableHead>Tickets</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Fee</TableHead>
                <TableHead>Issued by</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((refund) => (
                <TableRow key={refund.id}>
                  <TableCell className="whitespace-nowrap">
                    <LocalTime at={refund.createdAt} />
                  </TableCell>
                  <TableCell>
                    <p className="font-medium">{refund.organizationName}</p>
                    <p className="text-xs text-muted-foreground">
                      {refund.eventName}
                    </p>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {formatOrderNumber(refund.orderId)}
                  </TableCell>
                  <TableCell>
                    {refund.tickets
                      .map((t) => `${t.quantity} × ${t.name}`)
                      .join(', ') || '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCents(refund.amountCents)}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {refund.feeRefunded ? 'Returned' : 'Kept'}
                  </TableCell>
                  <TableCell>
                    <span className="whitespace-nowrap">{refund.issuedBy}</span>
                    {refund.issuedByPlatformOwner && (
                      <Badge variant="outline" className="mt-1 block w-fit">
                        Platform Owner
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <RefundStatusBadge status={refund.status} />
                  </TableCell>
                  <TableCell>
                    <Button asChild size="sm" variant="ghost">
                      <Link
                        href={`/organizer/events/${refund.eventId}/orders/${refund.orderId}?viewAs=${refund.ownerUserId}`}
                      >
                        Open
                        <ExternalLink className="ml-1 h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold">{value}</p>
    </div>
  );
}
