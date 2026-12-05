/**
 * Fills Events.timeZone where it is null (docs/plans/2026-12-venue-local-times.md,
 * "Backfill"). Stored moments are kept as they are. Rows nothing locates get
 * America/Jamaica and are printed for a person to check.
 *
 *   pnpm db:backfill-time-zones --dry-run
 *   pnpm db:backfill-time-zones
 */
import prisma from '@troptix/db';
import { DEFAULT_TIME_ZONE, venueTimeZone } from '@troptix/datetime';

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const events = await prisma.events.findMany({
    where: { timeZone: null },
    select: {
      id: true,
      name: true,
      startsAt: true,
      countryCode: true,
      latitude: true,
      longitude: true,
    },
    orderBy: { startsAt: 'asc' },
  });

  let filled = 0;
  for (const event of events) {
    const located = await venueTimeZone(event);
    const timeZone = located ?? DEFAULT_TIME_ZONE;
    if (!located) {
      console.log(
        `${event.id}  ${event.startsAt.toISOString()}  ${event.countryCode ?? '-'}  ${event.name}`
      );
    }
    if (dryRun) continue;
    const { count } = await prisma.events.updateMany({
      where: { id: event.id, timeZone: null },
      data: { timeZone },
    });
    filled += count;
  }

  console.log(
    dryRun
      ? `${events.length} events would be filled.`
      : `Filled ${filled} of ${events.length} events.`
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
