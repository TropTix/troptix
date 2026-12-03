import type { RefundStatusDto } from '@troptix/api';
import { Badge } from '@/components/ui/badge';

const STYLE: Record<RefundStatusDto, { label: string; className: string }> = {
  SUCCEEDED: {
    label: 'Succeeded',
    className: 'border-success/30 bg-success/10 text-success',
  },
  PENDING: {
    label: 'Pending',
    className: 'border-primary/30 bg-primary/10 text-primary',
  },
  FAILED: {
    label: 'Failed',
    className: 'border-destructive/30 bg-destructive/10 text-destructive',
  },
};

export function RefundStatusBadge({ status }: { status: RefundStatusDto }) {
  const { label, className } = STYLE[status];
  return (
    <Badge variant="outline" className={className}>
      {label}
    </Badge>
  );
}
