import { loadDemoEvents } from './loadDemoEvents';
import CheckoutDemo from './CheckoutDemo';

export default async function CheckoutDemoSection() {
  const events = await loadDemoEvents();
  const buy = events.at(-1);
  if (events.length < 2 || !buy?.tickets.some((t) => t.available)) return null;

  return (
    <section
      aria-labelledby="checkout-demo-heading"
      className="bg-background px-5 py-20 sm:py-28"
    >
      <div className="mx-auto flex max-w-5xl flex-col items-center gap-12 md:flex-row md:justify-between">
        <div className="max-w-md text-center md:text-left">
          <h2
            id="checkout-demo-heading"
            className="text-balance text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
          >
            Buying a ticket takes a few taps
          </h2>
          <p className="mt-4 text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg">
            Event pages can take their colors from the flyer. Buyers pick a
            ticket, confirm their details and pay, all without leaving the page.
          </p>
        </div>
        <CheckoutDemo events={events} />
      </div>
    </section>
  );
}
