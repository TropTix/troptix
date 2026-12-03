import * as React from 'react';
import type { OrderRefundState } from '@troptix/api';
import { Badge } from '@/components/ui/badge';

const LABEL: Record<string, string> = {
  COMPLETED: 'Completed',
  PENDING: 'Pending',
  CANCELLED: 'Cancelled',
};

const getBadgeVariant = (
  status: string
): React.ComponentProps<typeof Badge>['variant'] => {
  switch (status.toUpperCase()) {
    case 'COMPLETED':
      return 'default';
    case 'PENDING':
      return 'outline';
    case 'CANCELLED':
      return 'destructive';
    default:
      return 'secondary';
  }
};

export default function StatusBadge({
  status,
  refundState = 'none',
}: {
  status: string;
  refundState?: OrderRefundState;
}) {
  if (refundState === 'full') {
    return <Badge variant="secondary">Refunded</Badge>;
  }
  if (refundState === 'partial') {
    return (
      <Badge
        variant="outline"
        className="border-warning/40 bg-warning/10 text-warning"
      >
        Partially refunded
      </Badge>
    );
  }
  return (
    <Badge variant={getBadgeVariant(status)}>{LABEL[status] ?? status}</Badge>
  );
}
