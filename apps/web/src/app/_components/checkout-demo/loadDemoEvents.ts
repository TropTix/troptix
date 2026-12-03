import { getEventDetail, NotFoundError } from '@troptix/api/server';
import type { EventPageTheme } from '@troptix/api';

import prisma from '@/server/prisma';
import { eventFlyerUrl } from '@/lib/supabase/storage';

// Picked by hand. The last one is the event the demo buys a ticket for.
const DEMO_EVENT_IDS = [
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

export async function loadDemoEvents(): Promise<DemoEvent[]> {
  const events = await Promise.all(DEMO_EVENT_IDS.map(loadOne));
  return events.filter((e): e is DemoEvent => e !== null);
}
