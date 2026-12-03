import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ChevronLeft, Undo2 } from 'lucide-react';
import { getOrderDetail, NotFoundError } from '@troptix/api/server';
import { FeatureFlag, type OrderDetail, type OrderRefund } from '@troptix/api';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { LocalTime } from '@/components/LocalTime';
import { userToActor } from '@/server/actor';
import { getServerUser } from '@/server/authUser';
import { isFlagEnabled } from '@/server/lib/featureFlags';
import prisma from '@/server/prisma';
import { formatCents, getDateFormatter } from '@/lib/dateUtils';
import { formatOrderNumber } from '@/lib/utils';
import StatusBadge from '../_components/StatusBadge';
import { RefundDialog } from './_components/RefundDialog';
import { RefundStatusBadge } from '@/components/RefundStatusBadge';
import { TicketLine } from './_components/TicketLine';

export default async function OrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string; orderId: string }>;
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const user = await getServerUser();
  if (!user) redirect('/auth/signin');
  const actor = userToActor(user);
  const { eventId, orderId } = await params;
  const { viewAs } = await searchParams;

  let order: OrderDetail;
  try {
    order = await getOrderDetail(prisma, actor, eventId, orderId, {
      viewAsOrganizerUserId: viewAs,
    });
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const viewingAsOther =
    Boolean(viewAs) && viewAs !== user.uid && user.isPlatformOwner;
  const canRefund =
    order.refundLimitCents !== null &&
    (await isFlagEnabled(FeatureFlag.REFUNDS, {
      id: user.uid,
      email: user.email,
    }));

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="space-y-3">
        <Link
          href={`/organizer/events/${eventId}/orders`}
          className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="mr-1 h-4 w-4" />
          All orders
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-xs text-muted-foreground">
              {formatOrderNumber(order.id)}
            </p>
            <h1 className="text-2xl font-bold tracking-tight">
              {order.customer.name ?? order.customer.email ?? 'Order'}
            </h1>
            <p className="text-sm text-muted-foreground">
              {order.createdAt
                ? getDateFormatter(new Date(order.createdAt), 'PPP p')
                : 'Date unknown'}
            </p>
          </div>
          <StatusBadge status={order.status} refundState={order.refundState} />
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base">Tickets</CardTitle>
          {canRefund && (
            <RefundDialog
              eventId={eventId}
              orderId={order.id}
              tickets={order.tickets}
              viewAsOrganizerUserId={viewingAsOther ? viewAs : undefined}
              limitCents={order.refundLimitCents ?? 0}
            />
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {order.tickets.map((ticket) => (
            <TicketLine key={ticket.id} ticket={ticket} />
          ))}

          <Separator />

          <BreakdownRow label="Subtotal" cents={order.subtotalCents} />
          <BreakdownRow label="Fees" cents={order.feesCents} />
          <div className="flex items-center justify-between text-base font-semibold">
            <span>Total</span>
            <span>{formatCents(order.totalCents)}</span>
          </div>
          {order.refundedCents > 0 && (
            <>
              <BreakdownRow label="Refunded" cents={-order.refundedCents} />
              <div className="flex items-center justify-between text-sm font-medium">
                <span>Net paid</span>
                <span>
                  {formatCents(order.totalCents - order.refundedCents)}
                </span>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {order.refunds.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Refunds</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {order.refunds.map((refund) => (
              <RefundEntry key={refund.id} refund={refund} />
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Customer</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <InfoRow label="Name" value={order.customer.name} />
          <InfoRow label="Email" value={order.customer.email} />
          <InfoRow label="Phone" value={order.customer.phone} />
          <InfoRow label="Payment" value={order.paymentMethod} />
        </CardContent>
      </Card>
    </div>
  );
}

function RefundEntry({ refund }: { refund: OrderRefund }) {
  const tickets = refund.tickets
    .map((t) => `${t.quantity} × ${t.name}`)
    .join(', ');
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted">
        <Undo2 className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">
            {formatCents(refund.amountCents)} refunded
            {tickets ? ` · ${tickets}` : ''}
          </p>
          <RefundStatusBadge status={refund.status} />
        </div>
        <p className="text-xs text-muted-foreground">
          <LocalTime at={refund.createdAt} dateFormat="MMM d, yyyy, h:mm a" />
          {refund.issuedBy ? ` · by ${refund.issuedBy}` : ''} · service fee{' '}
          {refund.feeRefunded ? 'refunded' : 'kept'}
        </p>
        {refund.reason && (
          <p className="rounded-md bg-muted/60 px-2 py-1.5 text-xs">
            {refund.reason}
          </p>
        )}
      </div>
    </div>
  );
}

function BreakdownRow({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="flex items-center justify-between text-sm text-muted-foreground">
      <span>{label}</span>
      <span>{formatCents(cents)}</span>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{value ?? '—'}</span>
    </div>
  );
}
