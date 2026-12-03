'use client';

import { useState, useTransition } from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import type { OrderTicket } from '@troptix/api';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { formatCents } from '@/lib/dateUtils';
import { refundTickets } from '../../_actions/refundActions';
import { TicketLine } from './TicketLine';

export function RefundDialog({
  eventId,
  orderId,
  tickets,
  limitCents,
  viewAsOrganizerUserId,
}: {
  eventId: string;
  orderId: string;
  tickets: OrderTicket[];
  limitCents: number;
  /** Set when a Platform Owner refunds through View-as: no limit applies. */
  viewAsOrganizerUserId?: string;
}) {
  const asPlatformOwner = Boolean(viewAsOrganizerUserId);
  const refundable = tickets.filter((t) => t.refundable);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [refundFee, setRefundFee] = useState(false);
  const [reason, setReason] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const selected = refundable.filter((t) => picked.includes(t.id));
  const buyerGetsCents = selected.reduce(
    (sum, t) =>
      sum + (refundFee ? t.refundCents.feeReturned : t.refundCents.feeKept),
    0
  );
  const pickedFeeCents = selected.reduce(
    (sum, t) => sum + (t.refundCents.feeReturned - t.refundCents.feeKept),
    0
  );
  const nothingBack = selected.some(
    (t) => (refundFee ? t.refundCents.feeReturned : t.refundCents.feeKept) === 0
  );
  const overLimit = buyerGetsCents > limitCents;
  const allPicked = picked.length === refundable.length;

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setPicked([]);
      setRefundFee(false);
      setReason('');
      setServerError(null);
    }
  }

  function toggle(id: string, on: boolean) {
    setPicked((prev) => (on ? [...prev, id] : prev.filter((x) => x !== id)));
  }

  function submit() {
    setServerError(null);
    startTransition(async () => {
      const result = await refundTickets({
        eventId,
        orderId,
        ticketIds: picked,
        refundFee,
        reason: reason.trim() || undefined,
        viewAsOrganizerUserId,
      });
      if (result.success) {
        if (result.pending) {
          toast.info(`Refund of ${formatCents(buyerGetsCents)} is processing`);
        } else {
          toast.success(`Refunded ${formatCents(buyerGetsCents)}`);
        }
        reset(false);
      } else {
        setServerError(result.error);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Refund tickets
        </Button>
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-lg"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Refund tickets</DialogTitle>
          <DialogDescription>
            Refunded tickets stop working at the door. This can&apos;t be
            undone.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">Tickets</span>
              <button
                type="button"
                className="text-xs text-muted-foreground underline-offset-4 hover:underline"
                onClick={() =>
                  setPicked(allPicked ? [] : refundable.map((t) => t.id))
                }
              >
                {allPicked ? 'Clear' : 'Select all'}
              </button>
            </div>
            <div className="max-h-64 divide-y overflow-y-auto rounded-lg border">
              {refundable.map((ticket) => (
                <label
                  key={ticket.id}
                  className="flex cursor-pointer items-center gap-3 px-3 py-2.5"
                >
                  <input
                    type="checkbox"
                    aria-label={ticket.name}
                    checked={picked.includes(ticket.id)}
                    onChange={(e) => toggle(ticket.id, e.target.checked)}
                    className="h-4 w-4 shrink-0 accent-primary"
                  />
                  <div className="flex-1">
                    <TicketLine ticket={ticket} />
                  </div>
                </label>
              ))}
            </div>
            {nothingBack && (
              <p className="text-xs text-warning">
                A ticket you picked only has money to return if the service fee
                is refunded too.
              </p>
            )}
            {selected.some((t) => t.state === 'checked_in') && (
              <p className="text-xs text-warning">
                A ticket you picked was already scanned at the door.
              </p>
            )}
          </div>

          <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
            <div className="space-y-0.5">
              <Label htmlFor="refund-fee">Also refund the service fee</Label>
              <p className="text-xs text-muted-foreground">
                The buyer gets the{' '}
                {pickedFeeCents > 0 ? `${formatCents(pickedFeeCents)} ` : ''}
                fee back. It comes out of{' '}
                {asPlatformOwner ? 'the organizer’s' : 'your'} earnings.
              </p>
            </div>
            <Switch
              id="refund-fee"
              checked={refundFee}
              onCheckedChange={setRefundFee}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="refund-reason">Reason (optional)</Label>
            <Textarea
              id="refund-reason"
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Only your team sees this"
            />
          </div>

          <div className="space-y-1 rounded-lg bg-muted/60 p-3 text-sm">
            <div className="flex justify-between font-semibold">
              <span>Buyer gets back</span>
              <span className="tabular-nums">
                {formatCents(buyerGetsCents)}
              </span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>
                {asPlatformOwner
                  ? 'Comes off the organizer’s earnings'
                  : 'Comes off your earnings'}
              </span>
              <span className="tabular-nums">
                {formatCents(buyerGetsCents)}
              </span>
            </div>
            {!refundFee && pickedFeeCents > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>Service fee kept by TropTix</span>
                <span className="tabular-nums">
                  {formatCents(pickedFeeCents)}
                </span>
              </div>
            )}
          </div>

          {overLimit && asPlatformOwner && (
            <Alert variant="info">
              <ShieldCheck />
              <AlertTitle>
                Past this organizer&apos;s unpaid earnings
              </AlertTitle>
              <AlertDescription>
                They have {formatCents(Math.max(0, limitCents))} unpaid. As a
                Platform Owner you can still refund; their balance goes to{' '}
                {formatCents(limitCents - buyerGetsCents)} until later sales
                cover it.
              </AlertDescription>
            </Alert>
          )}
          {overLimit && !asPlatformOwner && (
            <Alert variant="warning">
              <AlertTriangle />
              <AlertTitle>More than you have left to be paid</AlertTitle>
              <AlertDescription>
                You have {formatCents(Math.max(0, limitCents))} in unpaid
                earnings, and this refund is {formatCents(buyerGetsCents)}.
                Contact TropTix support and we&apos;ll handle it.
              </AlertDescription>
            </Alert>
          )}
          {serverError && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertDescription>{serverError}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" disabled={isPending}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            disabled={
              selected.length === 0 ||
              nothingBack ||
              (overLimit && !asPlatformOwner) ||
              isPending
            }
            onClick={submit}
          >
            {isPending ? 'Refunding…' : `Refund ${formatCents(buyerGetsCents)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
