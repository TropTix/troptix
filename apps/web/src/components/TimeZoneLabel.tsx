import { Globe } from 'lucide-react';
import { cn } from '@/lib/utils';

export function TimeZoneLabel({
  timeZone,
  className,
}: {
  timeZone: string;
  className?: string;
}) {
  return (
    <p
      className={cn(
        'flex items-center gap-1.5 text-sm text-muted-foreground',
        className
      )}
    >
      <Globe aria-hidden className="h-3.5 w-3.5" />
      <span className="sr-only">Time zone: </span>
      {timeZone.replaceAll('_', ' ')}
    </p>
  );
}
