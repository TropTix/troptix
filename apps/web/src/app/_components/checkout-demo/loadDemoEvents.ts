import {
  getEventDetail,
  listPublicEvents,
  NotFoundError,
} from '@troptix/api/server';
import type { EventPageTheme } from '@troptix/api';

import prisma from '@/server/prisma';
import { eventFlyerUrl } from '@/lib/supabase/storage';

// Picked by hand from production. The last one is the event the demo buys a
// ticket for.
const PRODUCTION_EVENT_IDS = [
  'MP0ZGN16ZMP3',
  'SIMCULJMKH21',
  'D2GM8FTZS2IO',
  'LWS4IB3VE39A',
  'GAFRHDGA2XPL',
];

export type DemoTicket = {
  name: string;
  priceCents: number;
  feesCents: number;
  available: boolean;
};

export type DemoEvent = {
  id: string;
  name: string;
  place: string;
  flyerUrl: string;
  fromPriceCents: number | null;
  theme: Exclude<EventPageTheme, 'off'>;
  tickets: DemoTicket[];
};

async function loadOne(eventId: string): Promise<DemoEvent | null> {
  try {
    const event = await getEventDetail(prisma, { eventId });
    const flyerUrl = eventFlyerUrl(event.imageUrl);
    if (event.isDraft || !flyerUrl) return null;
    return {
      id: event.id,
      name: event.name,
      place: event.venue ?? event.address.split(',')[0],
      flyerUrl,
      fromPriceCents: event.hidePrice ? null : event.fromPriceCents,
      theme: event.pageTheme === 'off' ? 'wash' : event.pageTheme,
      tickets: event.tickets.slice(0, 3).map((t) => ({
        name: t.name,
        priceCents: t.priceCents,
        feesCents: t.feesCents,
        available: t.saleStatus === 'onSale',
      })),
    };
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
}

// Preview and local databases don't have the production events.
async function demoEventIds(): Promise<string[]> {
  if (process.env.VERCEL_ENV === 'production') return PRODUCTION_EVENT_IDS;
  const events = await listPublicEvents(prisma);
  return events
    .filter((e) => e.imageUrl)
    .slice(0, PRODUCTION_EVENT_IDS.length)
    .map((e) => e.id);
}

export async function loadDemoEvents(): Promise<DemoEvent[]> {
  const events = await Promise.all((await demoEventIds()).map(loadOne));
  return events.filter((e): e is DemoEvent => e !== null);
}
