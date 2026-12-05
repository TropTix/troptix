const SINGLE_ZONE_COUNTRIES: Record<string, string> = {
  JM: 'America/Jamaica',
  TT: 'America/Port_of_Spain',
  GB: 'Europe/London',
};

export type VenueLocation = {
  countryCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

/**
 * The zone a venue most likely sits in, or null when nothing about the venue
 * says. tz-lookup is approximate near zone borders, so callers show the result
 * where the organizer can correct it.
 */
export async function venueTimeZone(
  venue: VenueLocation
): Promise<string | null> {
  const code = venue.countryCode?.toUpperCase();
  if (code && SINGLE_ZONE_COUNTRIES[code]) return SINGLE_ZONE_COUNTRIES[code];
  if (venue.latitude == null || venue.longitude == null) return null;
  const { default: tzLookup } = await import('@photostructure/tz-lookup');
  return tzLookup(venue.latitude, venue.longitude);
}

export const DEFAULT_TIME_ZONE = 'America/Jamaica';

/** An Event's zone, or the one the backfill will give it while the column is still null. */
export async function eventTimeZone(
  event: VenueLocation & { timeZone: string | null }
): Promise<string> {
  return event.timeZone ?? (await venueTimeZone(event)) ?? DEFAULT_TIME_ZONE;
}
