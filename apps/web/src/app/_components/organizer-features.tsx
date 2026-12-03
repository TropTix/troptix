import { Bricolage_Grotesque } from 'next/font/google';
import Image from 'next/image';

import { cn } from '@/lib/utils';
import { themeStyle } from '@/lib/flyerTheme';

const displayFont = Bricolage_Grotesque({ subsets: ['latin'] });

// On Deck: Aftersun (LWS4IB3VE39A) as it is on TropTix: its flyer, stored
// palette and ticket types.
const AFTERSUN = {
  flyer:
    'https://mxcttyliflmqpyweisnh.supabase.co/storage/v1/object/public/event-flyers/0048a85f-4a7b-4ddb-ad84-00b8b4524c91.png',
  palette: { dominant: '#B24837', candidates: ['#B24837'], chosenAccent: null },
  ticketTypes: [
    { name: 'Super Early Bird', price: '$65' },
    { name: 'Early Bird', price: '$75' },
    { name: 'General', price: '$85' },
  ],
};

type Beat = {
  when: string;
  title: string;
  body: string;
  detail?: React.ReactNode;
};

const BEATS: Beat[] = [
  {
    when: 'Weeks out',
    title: 'The flyer goes up',
    body: 'Upload the flyer and the event page takes its colors, the way this section does. Each ticket type gets its own price, limit and sale window.',
    detail: (
      <ul className="mt-3 flex flex-wrap gap-2">
        {AFTERSUN.ticketTypes.map((t) => (
          <li
            key={t.name}
            className="rounded-full border border-foreground/15 bg-card px-3 py-1 text-xs"
          >
            {t.name}{' '}
            <span className="font-semibold tabular-nums">{t.price}</span>
          </li>
        ))}
      </ul>
    ),
  },
  {
    when: 'On sale',
    title: 'One link does the selling',
    body: 'Post the link and buyers pay by card in a few taps. Sales by ticket type show up on your dashboard as they happen.',
  },
  {
    when: 'The week of',
    title: 'Promoters get their own code',
    body: 'An access code unlocks a ticket type only promoters and guest lists can see.',
  },
  {
    when: 'Sunday, 5pm',
    title: 'Doors',
    body: 'Scan tickets at the door with the TropTix Organizer app, or look a guest up by name.',
  },
  {
    when: 'After',
    title: 'Get paid',
    body: 'Request a payout to your bank from the dashboard.',
  },
];

export default function OrganizerFeatures() {
  return (
    <section
      aria-labelledby="organizer-features-heading"
      style={themeStyle('wash', AFTERSUN.palette)}
      className="bg-background px-5 py-20 text-foreground sm:py-28"
    >
      <div className="mx-auto grid max-w-5xl gap-12 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:gap-16">
        <div className="md:sticky md:top-24 md:self-start">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            On Deck: Aftersun · Port Royal
          </p>
          <h2
            id="organizer-features-heading"
            className={cn(
              'mt-3 text-balance text-3xl font-bold tracking-tight sm:text-4xl',
              displayFont.className
            )}
          >
            From flyer to payout
          </h2>
          <p className="mt-4 text-pretty leading-relaxed text-muted-foreground">
            On Deck runs Aftersun, a sunset party cruise, on TropTix. This is
            what that takes, step by step.
          </p>
          <div className="relative mt-8 aspect-4/5 w-full max-w-sm overflow-hidden rounded-2xl shadow-lg">
            <Image
              src={AFTERSUN.flyer}
              alt="On Deck: Aftersun flyer"
              fill
              sizes="(min-width: 768px) 384px, 100vw"
              className="object-cover"
            />
          </div>
        </div>

        <ol className="relative border-l border-foreground/15 md:mt-28">
          {BEATS.map((beat) => (
            <li key={beat.title} className="relative pb-10 pl-7 last:pb-0">
              <span
                aria-hidden
                className="absolute -left-[5px] top-1.5 size-2.5 rounded-full bg-primary"
              />
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">
                {beat.when}
              </p>
              <h3 className="mt-1.5 text-lg font-semibold tracking-tight">
                {beat.title}
              </h3>
              <p className="mt-1 max-w-prose text-pretty text-sm leading-relaxed text-muted-foreground">
                {beat.body}
              </p>
              {beat.detail}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
