import { describe, expect, it } from 'vitest';
import { eventTimeZone, venueTimeZone } from './venueTimeZone';

describe('venueTimeZone', () => {
  it.each([
    ['Kingston', { countryCode: 'JM' }, 'America/Jamaica'],
    ['Port of Spain', { countryCode: 'tt' }, 'America/Port_of_Spain'],
    ['London', { countryCode: 'GB' }, 'Europe/London'],
    [
      'Brooklyn',
      { countryCode: 'US', latitude: 40.6782, longitude: -73.9442 },
      'America/New_York',
    ],
    [
      'Toronto',
      { countryCode: 'CA', latitude: 43.6532, longitude: -79.3832 },
      'America/Toronto',
    ],
    [
      'Los Angeles',
      { countryCode: 'US', latitude: 34.0522, longitude: -118.2437 },
      'America/Los_Angeles',
    ],
  ])('%s', async (_name, venue, zone) => {
    expect(await venueTimeZone(venue)).toBe(zone);
  });

  it('returns null when nothing locates the venue', async () => {
    expect(await venueTimeZone({ countryCode: 'US' })).toBeNull();
    expect(await venueTimeZone({})).toBeNull();
  });
});

describe('eventTimeZone', () => {
  it('prefers the stored zone, then the venue, then Jamaica', async () => {
    expect(
      await eventTimeZone({ timeZone: 'America/Chicago', countryCode: 'JM' })
    ).toBe('America/Chicago');
    expect(await eventTimeZone({ timeZone: null, countryCode: 'GB' })).toBe(
      'Europe/London'
    );
    expect(await eventTimeZone({ timeZone: null })).toBe('America/Jamaica');
  });
});
