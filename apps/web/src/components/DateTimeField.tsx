'use client';

import * as React from 'react';
import {
  addDays,
  addYears,
  differenceInCalendarDays,
  format,
  getHours,
  getMinutes,
  set,
  startOfDay,
  subYears,
} from 'date-fns';
import { tz, TZDate } from '@date-fns/tz';
import { fromWallClock, toWallClock } from '@troptix/datetime';
import { Calendar as CalendarIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Label } from '@/components/ui/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

const TIME_OPTIONS = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4);
  const m = (i % 4) * 15;
  return {
    value: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    label: format(new Date(2000, 0, 1, h, m), 'h:mmaaa'),
  };
});

// An off-grid value (a saved 6:20pm from the old free-form input) is kept as
// an extra option so opening the editor never silently moves the time.
function TimeSelect({
  value,
  timeZone,
  onChange,
}: {
  value: Date | undefined;
  timeZone: string;
  onChange: (next: Date) => void;
}) {
  const current = value ? toWallClock(value, timeZone) : undefined;
  const onGrid = !current || TIME_OPTIONS.some((o) => o.value === current.time);
  const options =
    onGrid || !value
      ? TIME_OPTIONS
      : [
          ...TIME_OPTIONS,
          {
            value: current.time,
            label: format(value, 'h:mmaaa', { in: tz(timeZone) }),
          },
        ].sort((a, b) => a.value.localeCompare(b.value));
  return (
    <Select
      value={current?.time}
      onValueChange={(time) => {
        // Radix also reports '' from its hidden native select when the value changes.
        if (current && time) {
          onChange(fromWallClock({ ...current, time }, timeZone));
        }
      }}
    >
      <SelectTrigger className="w-28 shrink-0 font-normal">
        <SelectValue placeholder="Time" />
      </SelectTrigger>
      <SelectContent position="popper" className="max-h-64">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type DateTimeFieldProps = {
  value?: Date;
  onChange: (next: Date) => void;
  /** The Event's zone: the field reads and writes its wall clock (ADR 0021). */
  timeZone: string;
  label?: string;
  disabledBefore?: Date;
  className?: string;
} & Omit<
  React.ComponentProps<typeof Button>,
  'value' | 'onChange' | 'className'
>;

/**
 * `toWallClock` out / `fromWallClock` back is a matched pair (CLAUDE.md
 * "Dates and times") — this component is the one place that pair lives. Rest
 * props (id, aria-*, ref) must land on the trigger button so a wrapping
 * FormControl's label/error wiring reaches the focusable control.
 */
export function DateTimeField({
  value,
  onChange,
  timeZone,
  label,
  disabledBefore,
  className,
  ...triggerProps
}: DateTimeFieldProps) {
  const [open, setOpen] = React.useState(false);
  const inZone = { in: tz(timeZone) };
  const anchor = new TZDate(value ?? new Date(), timeZone);
  return (
    <div className={cn('grid w-fit gap-2', className)}>
      {label ? <Label>{label}</Label> : null}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" className="font-normal" {...triggerProps}>
            <CalendarIcon className="text-muted-foreground" />
            {value ? (
              <>
                {format(value, 'LLL dd, y', inZone)}
                <span aria-hidden className="h-4 w-px bg-border" />
                {format(value, 'p', inZone)}
              </>
            ) : (
              <span className="text-muted-foreground">Select date & time</span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto overflow-hidden p-0" align="start">
          <Calendar
            mode="single"
            timeZone={timeZone}
            selected={value && new TZDate(value, timeZone)}
            defaultMonth={anchor}
            captionLayout="dropdown"
            // Without explicit bounds, the year dropdown clamps navigation to
            // the current year (react-day-picker v10 default).
            startMonth={subYears(anchor, 5)}
            endMonth={addYears(anchor, 5)}
            disabled={
              disabledBefore
                ? { before: startOfDay(disabledBefore, inZone) }
                : undefined
            }
            autoFocus
            onSelect={(d) => {
              if (!d) return;
              const date = format(d, 'yyyy-MM-dd', inZone);
              const time = value ? toWallClock(value, timeZone).time : '00:00';
              onChange(fromWallClock({ date, time }, timeZone));
            }}
          />
          <div className="flex items-center justify-between gap-2 border-t p-3">
            <TimeSelect value={value} timeZone={timeZone} onChange={onChange} />
            <Button size="sm" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

type InZone = { in: ReturnType<typeof tz> };

const minutesOfDay = (d: Date, inZone: InZone) =>
  getHours(d, inZone) * 60 + getMinutes(d, inZone);

// Instant arithmetic (getTime deltas) counts DST offsets — calendar days plus
// clock minutes keeps ADR 0021's "the wall clock is the truth".
function wallClockMinutesBetween(from: Date, to: Date, inZone: InZone) {
  return (
    differenceInCalendarDays(to, from, inZone) * 1440 +
    (minutesOfDay(to, inZone) - minutesOfDay(from, inZone))
  );
}

// Shift `base` by the wall-clock delta from `from` to `to`, so a start move
// across a DST change never drifts the end's wall-clock time.
function shiftByWallClockDelta(
  base: Date,
  from: Date,
  to: Date,
  inZone: InZone
): Date {
  const dayDelta = differenceInCalendarDays(to, from, inZone);
  const minuteTotal =
    minutesOfDay(base, inZone) +
    (minutesOfDay(to, inZone) - minutesOfDay(from, inZone));
  const dayCarry = Math.floor(minuteTotal / 1440);
  const minutes = minuteTotal - dayCarry * 1440;
  const shifted = set(
    addDays(base, dayDelta + dayCarry, inZone),
    {
      hours: Math.floor(minutes / 60),
      minutes: minutes % 60,
      seconds: 0,
      milliseconds: 0,
    },
    inZone
  );
  return new Date(shifted.getTime());
}

function formatDuration(mins: number): string {
  if (mins < 0) return 'ends before it starts';
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const parts = [
    d > 0 ? `${d} ${d === 1 ? 'day' : 'days'}` : null,
    h > 0 ? `${h}h` : null,
    m > 0 ? `${m}m` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : '0m';
}

export function DateTimeRangeFields({
  start,
  end,
  timeZone,
  onChange,
  startLabel = 'Starts',
  endLabel = 'Ends',
  startFieldProps,
  endFieldProps,
}: {
  start: Date;
  end: Date;
  timeZone: string;
  onChange: (next: { start: Date; end: Date }) => void;
  startLabel?: string;
  endLabel?: string;
  startFieldProps?: Omit<DateTimeFieldProps, 'value' | 'onChange' | 'timeZone'>;
  endFieldProps?: Omit<DateTimeFieldProps, 'value' | 'onChange' | 'timeZone'>;
}) {
  const inZone = { in: tz(timeZone) };
  const durationMins = wallClockMinutesBetween(start, end, inZone);
  // <= 0 matches the schemas' strict ends-after-starts refines, so the pill
  // never looks fine while the form shows a range error.
  const invalid = durationMins <= 0;
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
      <div className="grid w-fit gap-2">
        <div className="flex h-5 items-center gap-2">
          <Label>{startLabel}</Label>
          <span
            className={cn(
              'rounded-full border px-2 py-px text-xs whitespace-nowrap',
              invalid
                ? 'border-destructive text-destructive'
                : 'text-muted-foreground'
            )}
          >
            {formatDuration(durationMins)}
          </span>
        </div>
        <DateTimeField
          value={start}
          timeZone={timeZone}
          onChange={(next) =>
            onChange({
              start: next,
              end: shiftByWallClockDelta(end, start, next, inZone),
            })
          }
          {...startFieldProps}
        />
      </div>
      <div className="grid w-fit gap-2">
        <div className="flex h-5 items-center">
          <Label>{endLabel}</Label>
        </div>
        <DateTimeField
          value={end}
          timeZone={timeZone}
          onChange={(next) => onChange({ start, end: next })}
          disabledBefore={start}
          {...endFieldProps}
        />
      </div>
    </div>
  );
}
