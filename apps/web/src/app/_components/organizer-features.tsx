import { Bricolage_Grotesque } from 'next/font/google';
import { Check, Landmark, Lock, ScanLine } from 'lucide-react';

import { cn } from '@/lib/utils';

const displayFont = Bricolage_Grotesque({ subsets: ['latin'] });

const DAILY_SALES = [4, 6, 5, 9, 7, 12, 10, 14, 11, 18, 16, 22, 27, 34];

export default function OrganizerFeatures() {
  return (
    <section
      aria-labelledby="organizer-features-heading"
      className="bg-background px-5 py-20 sm:py-28"
    >
      <div className="mx-auto max-w-5xl">
        <div className="max-w-2xl">
          <h2
            id="organizer-features-heading"
            className={cn(
              'text-balance text-3xl font-bold tracking-tight text-foreground sm:text-4xl',
              displayFont.className
            )}
          >
            Run the whole night from one place
          </h2>
          <p className="mt-4 text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg">
            Set up ticket types, watch sales come in, check guests in at the
            door and get paid, without stitching tools together.
          </p>
        </div>

        <div className="mt-12 grid gap-5 md:grid-cols-2">
          <Feature
            title="Sell tickets your way"
            body="Early bird, general and VIP, each with its own price, limit and sale window. Hide a ticket type behind an access code for guest lists and promoters."
          >
            <TicketTypesVignette />
          </Feature>
          <Feature
            title="See sales as they happen"
            body="Revenue, tickets sold and sales by ticket type, updated as orders come in."
          >
            <SalesVignette />
          </Feature>
          <Feature
            title="Check guests in at the door"
            body="Scan tickets with the TropTix Organizer app, or search the guest list by name."
          >
            <CheckInVignette />
          </Feature>
          <Feature
            title="Get paid"
            body="Connect your bank and request a payout from your dashboard."
          >
            <PayoutVignette />
          </Feature>
        </div>
      </div>
    </section>
  );
}

function Feature({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border bg-card">
      <div
        aria-hidden
        className="flex items-center justify-center bg-muted/60 p-6 md:h-80"
      >
        {children}
      </div>
      <div className="p-6">
        <h3 className="text-lg font-semibold tracking-tight text-foreground">
          {title}
        </h3>
        <p className="mt-1.5 text-pretty text-sm leading-relaxed text-muted-foreground">
          {body}
        </p>
      </div>
    </div>
  );
}

function Panel({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'w-full max-w-sm rounded-xl border bg-card p-4 text-sm text-card-foreground shadow-sm',
        className
      )}
    >
      {children}
    </div>
  );
}

function TicketTypesVignette() {
  const types = [
    { name: 'Early bird', price: '$35.00', state: 'Sold out' },
    { name: 'General admission', price: '$45.00', state: '212 of 300 sold' },
    { name: 'VIP table', price: '$120.00', state: 'Code: VIPLIST', code: true },
  ];
  return (
    <Panel className="grid gap-2 p-3">
      {types.map((t) => (
        <div
          key={t.name}
          className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5"
        >
          <div className="min-w-0">
            <p className="truncate font-medium">{t.name}</p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t.price}
            </p>
          </div>
          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
              t.code
                ? 'bg-primary/10 text-primary'
                : 'bg-muted text-muted-foreground'
            )}
          >
            {t.code && <Lock className="size-3" />}
            {t.state}
          </span>
        </div>
      ))}
    </Panel>
  );
}

function SalesVignette() {
  const max = Math.max(...DAILY_SALES);
  return (
    <Panel>
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground">Revenue</p>
          <p className="text-2xl font-bold tracking-tight tabular-nums">
            $12,480
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs text-muted-foreground">Tickets sold</p>
          <p className="text-lg font-semibold tabular-nums">284</p>
        </div>
      </div>
      <div className="mt-4 flex h-20 items-end gap-1">
        {DAILY_SALES.map((n, i) => (
          <div
            key={i}
            className={cn(
              'flex-1 rounded-sm',
              i === DAILY_SALES.length - 1 ? 'bg-primary' : 'bg-primary/25'
            )}
            style={{ height: `${(n / max) * 100}%` }}
          />
        ))}
      </div>
      <div className="mt-4 grid gap-2.5 text-xs">
        <SoldBar label="General admission" sold={212} capacity={300} />
        <SoldBar label="VIP table" sold={72} capacity={80} />
      </div>
    </Panel>
  );
}

function SoldBar({
  label,
  sold,
  capacity,
}: {
  label: string;
  sold: number;
  capacity: number;
}) {
  return (
    <div>
      <div className="flex justify-between">
        <span>{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {sold} / {capacity}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${(sold / capacity) * 100}%` }}
        />
      </div>
    </div>
  );
}

function CheckInVignette() {
  return (
    <Panel className="grid gap-3">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <ScanLine className="size-4" /> Scanner
        </span>
        <span className="tabular-nums">186 / 284 checked in</span>
      </div>
      <div className="flex items-center gap-3 rounded-lg bg-emerald-50 px-3 py-3 text-emerald-900 ring-1 ring-emerald-200">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
          <Check className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold">Checked in</p>
          <p className="truncate text-xs text-emerald-800">
            Maya Thompson · General admission
          </p>
        </div>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full w-[65%] rounded-full bg-emerald-600" />
      </div>
    </Panel>
  );
}

function PayoutVignette() {
  return (
    <Panel className="grid gap-3">
      <div>
        <p className="text-xs text-muted-foreground">Available to pay out</p>
        <p className="text-2xl font-bold tracking-tight tabular-nums">
          $8,940.20
        </p>
      </div>
      <div className="flex items-center gap-3 rounded-lg border px-3 py-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
          <Landmark className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">Payout requested</p>
          <p className="text-xs text-muted-foreground">To bank •••• 4821</p>
        </div>
        <span className="text-sm font-semibold tabular-nums">$3,200.00</span>
      </div>
      <span className="grid h-9 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
        Request payout
      </span>
    </Panel>
  );
}
