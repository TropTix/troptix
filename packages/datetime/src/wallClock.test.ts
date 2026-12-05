import { describe, expect, it } from 'vitest';
import {
  changeZone,
  fromWallClock,
  isValidTimeZone,
  toWallClock,
} from './wallClock';

describe('fromWallClock', () => {
  it('reads the clock in the given zone, not the process zone', () => {
    expect(
      fromWallClock({ date: '2026-08-15', time: '19:00' }, 'America/Jamaica')
    ).toEqual(new Date('2026-08-16T00:00:00Z'));
  });

  it('moves a time skipped by spring-forward an hour later', () => {
    const instant = fromWallClock(
      { date: '2027-03-14', time: '02:30' },
      'America/New_York'
    );
    expect(instant).toEqual(new Date('2027-03-14T07:30:00Z'));
    expect(toWallClock(instant, 'America/New_York')).toEqual({
      date: '2027-03-14',
      time: '03:30',
    });
  });

  it('takes the first of a time that happens twice on fall-back', () => {
    expect(
      fromWallClock({ date: '2026-11-01', time: '01:30' }, 'America/New_York')
    ).toEqual(new Date('2026-11-01T05:30:00Z'));
  });

  it('throws instead of returning an Invalid Date', () => {
    expect(() =>
      fromWallClock({ date: '2026-08-15', time: '' }, 'America/Jamaica')
    ).toThrow(RangeError);
    expect(() =>
      fromWallClock({ date: '2026-08-15', time: '19:00' }, '')
    ).toThrow(RangeError);
  });

  it('handles half-hour offsets', () => {
    expect(
      fromWallClock({ date: '2026-01-10', time: '20:00' }, 'America/St_Johns')
    ).toEqual(new Date('2026-01-10T23:30:00Z'));
  });
});

describe('round trip', () => {
  const zones = [...Intl.supportedValuesOf('timeZone'), 'UTC'];
  const readings = [
    { date: '2026-06-15', time: '19:00' },
    { date: '2027-03-14', time: '12:00' },
    { date: '2026-11-01', time: '12:00' },
    { date: '2026-12-31', time: '23:45' },
  ];

  it.each(zones)('keeps the wall clock in %s', (zone) => {
    for (const reading of readings) {
      expect(toWallClock(fromWallClock(reading, zone), zone)).toEqual(reading);
    }
  });
});

describe('changeZone', () => {
  it('keeps 7:00 PM and moves the moment', () => {
    const kingston = new Date('2026-08-16T00:00:00Z');
    const moved = changeZone(kingston, 'America/Jamaica', 'America/New_York');
    expect(moved).toEqual(new Date('2026-08-15T23:00:00Z'));
    expect(toWallClock(moved, 'America/New_York').time).toBe('19:00');
  });
});

describe('isValidTimeZone', () => {
  it('accepts IANA names and rejects anything else', () => {
    expect(isValidTimeZone('America/Jamaica')).toBe(true);
    expect(isValidTimeZone('Etc/GMT+5')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
});
