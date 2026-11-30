import { test, expect } from '../lib/test';
import { BUYER } from '../lib/events';
import {
  CARDS,
  openCheckout,
  addTickets,
  fillContact,
  fillCard,
} from '../lib/checkout';

test('a buyer whose browser could not load Stripe.js can retry and pay', async ({
  page,
  factory,
}) => {
  const event = await factory.createPaidEvent();
  let stripeJsBlocked = true;
  await page.route('https://js.stripe.com/**', (route) =>
    stripeJsBlocked ? route.abort() : route.fallback()
  );

  await test.step('Reach the payment step with Stripe.js blocked', async () => {
    await openCheckout(page, event.id, /Get Tickets/);
    await addTickets(page, event.ticketTypes.ga.id, 1);
    await page.getByRole('button', { name: 'Continue' }).click();
    await fillContact(page, BUYER);
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await expect(
      page.getByText('We couldn’t load the payment form')
    ).toBeVisible();
  });

  await test.step('Try again once Stripe.js is reachable, then pay', async () => {
    stripeJsBlocked = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await fillCard(page, CARDS.success);
    await page.getByRole('button', { name: /^Pay \$/ }).click();
    await expect(page.getByText(/Order confirmed · 1 ticket/)).toBeVisible({
      timeout: 30_000,
    });
  });
});
