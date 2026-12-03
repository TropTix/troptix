import { Anton } from 'next/font/google';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { cn } from '@/lib/utils';

const posterFont = Anton({ weight: '400', subsets: ['latin'] });

const FLYER_BUCKET =
  'https://mxcttyliflmqpyweisnh.supabase.co/storage/v1/object/public/event-flyers';

const EVENTS = [
  {
    name: 'On Deck: Aftersun',
    kind: 'Sunset party cruise',
    flyer: '0048a85f-4a7b-4ddb-ad84-00b8b4524c91.png',
  },
  {
    name: 'Masters of Medicine 2027',
    kind: 'Medical conference',
    flyer: 'fe761997-58fe-4821-b373-78a48732a7f7.png',
  },
  {
    name: 'The Garden Live',
    kind: 'Live music',
    flyer: 'fc229b92-709f-430e-af05-07c3ede08491.jpg',
  },
  {
    name: 'Campion College 10-Year Reunion',
    kind: 'Class reunion',
    flyer: '71313453-5d2b-4e4a-949a-2cf010c83cb4.jpg',
  },
  {
    name: 'On Deck',
    kind: 'Party series',
    flyer: '9e2ad5ab-490f-406f-9012-1b4167c8fc3f.jpg',
  },
  {
    name: 'Masters of Medicine',
    kind: 'Medical conference',
    flyer: 'ee7f455a-c32b-483a-a35c-04fcad730642.jpg',
  },
];

const FEATURES = [
  {
    word: 'Tickets',
    line: 'Early bird, general, VIP. Each with its own price, limit and sale window.',
  },
  {
    word: 'Codes',
    line: 'Promoter and guest-list tickets that only show up with a code.',
  },
  {
    word: 'The door',
    line: 'Scan tickets with the TropTix Organizer app, or find a guest by name.',
  },
  { word: 'Payouts', line: 'Request a payout to your bank.' },
];

export default function OrganizerFeatures() {
  return (
    <section
      aria-labelledby="organizer-features-heading"
      className="bg-background px-5 py-20 text-foreground sm:py-28"
    >
      <div className="mx-auto max-w-6xl">
        <h2
          id="organizer-features-heading"
          className={cn(
            'text-[clamp(2.75rem,9vw,6.5rem)] uppercase leading-[0.92]',
            posterFont.className
          )}
        >
          Fetes. Reunions.
          <br />
          Conferences.
        </h2>
        <p className="mt-5 max-w-md text-lg text-muted-foreground">
          Organizers across Jamaica already sell with TropTix.
        </p>

        <ul className="mt-12 grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 md:gap-x-6">
          {EVENTS.map((event) => (
            <li key={event.flyer}>
              <div className="relative aspect-4/5 overflow-hidden rounded-lg bg-muted">
                <Image
                  src={`${FLYER_BUCKET}/${event.flyer}`}
                  alt={`${event.name} flyer`}
                  fill
                  sizes="(min-width: 768px) 360px, 50vw"
                  className="object-cover"
                />
              </div>
              <p className="mt-3 text-sm font-semibold leading-snug sm:text-base">
                {event.name}
              </p>
              <p className="text-sm text-muted-foreground">{event.kind}</p>
            </li>
          ))}
        </ul>

        <dl className="mt-24 border-t">
          {FEATURES.map((f) => (
            <div
              key={f.word}
              className="grid gap-2 border-b py-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-center md:gap-8"
            >
              <dt
                className={cn(
                  'text-5xl uppercase leading-none sm:text-6xl',
                  posterFont.className
                )}
              >
                {f.word}
              </dt>
              <dd className="text-base text-muted-foreground sm:text-lg">
                {f.line}
              </dd>
            </div>
          ))}
        </dl>

        <Link
          href="/organizer/events/new"
          className="mt-12 inline-flex h-14 items-center gap-2 rounded-full bg-foreground px-8 text-base font-semibold text-background transition-colors hover:bg-foreground/90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          Create your event <ArrowRight className="size-4" />
        </Link>
      </div>
    </section>
  );
}
