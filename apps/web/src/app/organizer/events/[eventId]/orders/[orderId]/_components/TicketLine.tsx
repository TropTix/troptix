import type { OrderTicket } from '@troptix/api';

import { Badge } from '@/components/ui/badge';
import { formatCents } from '@/lib/dateUtils';
import { cn } from '@/lib/utils';

const VOID = new Set<OrderTicket['state']>(['refunded', 'cancelled']);

export function TicketLine({ ticket }: { ticket: OrderTicket }) {
  const isVoid = VOID.has(ticket.state);
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 text-sm',
        isVoid && 'text-muted-foreground'
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className={cn(isVoid && 'line-through')}>{ticket.name}</span>
        {ticket.state === 'checked_in' && (
          <Badge variant="outline" className="font-normal">
            Checked in
          </Badge>
        )}
        {ticket.state === 'refunded' && (
          <Badge variant="secondary">Refunded</Badge>
        )}
        {ticket.state === 'cancelled' && (
          <Badge variant="secondary">Cancelled</Badge>
        )}
      </div>
      <span
        className={cn('font-medium tabular-nums', isVoid && 'line-through')}
      >
        {formatCents(ticket.priceCents)}
      </span>
    </div>
  );
}
