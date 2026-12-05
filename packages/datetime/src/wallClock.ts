import { TZDate } from '@date-fns/tz';
import { format } from 'date-fns';

/** A venue's clock reading: `date` is `yyyy-MM-dd`, `time` is `HH:mm`. */
export type WallClock = { date: string; time: string };

export function toWallClock(instant: Date, timeZone: string): WallClock {
  const local = new TZDate(instant, timeZone);
  return { date: format(local, 'yyyy-MM-dd'), time: format(local, 'HH:mm') };
}

/**
 * A time skipped by a spring-forward change moves an hour later; a time that
 * happens twice on a fall-back day resolves to the first one.
 */
export function fromWallClock({ date, time }: WallClock, timeZone: string) {
  const [year, month, day] = date.split('-').map(Number);
  const [hours, minutes] = time.split(':').map(Number);
  const local = new TZDate(year, month - 1, day, hours, minutes, timeZone);
  if (isNaN(local.getTime())) {
    throw new RangeError(`Invalid wall clock ${date} ${time} in "${timeZone}"`);
  }
  return new Date(local.getTime());
}

/** Same wall-clock reading, moved from one zone to another (ADR 0021 rule 2). */
export function changeZone(instant: Date, from: string, to: string): Date {
  return fromWallClock(toWallClock(instant, from), to);
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}
