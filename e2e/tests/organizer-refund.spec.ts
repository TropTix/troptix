import { test, expect } from '../lib/test';
import { GA } from '../lib/events';
import { signInAs } from '../lib/auth';
import { getRefundForOrder, getTickets, insertPaidOrder } from '../lib/db';

// 2 × GA at $25.00 + $2.50 passed fee. The Organizer refunds one ticket and
// TropTix keeps its fee, so the buyer gets $25.00 back. The fake Stripe
// answers the refund as succeeded.
test('an organizer refunds one ticket from a paid order', async ({
  page,
  context,
  factory,
}) => {
  const event = await factory.createPaidEvent();
  const { orderId, ticketIds } = await insertPaidOrder({
    eventId: event.id,
    ticketTypeId: event.ticketTypes.ga.id,
    quantity: 2,
    priceCents: GA.priceCents,
    feesCents: GA.feesCents,
  });
  const signOut = await signInAs(context, event.owner);

  try {
    await test.step('Refund the first ticket, keeping the fee', async () => {
      await page.goto(`/organizer/events/${event.id}/orders/${orderId}`);
      await page.getByRole('button', { name: 'Refund tickets' }).click();
      const dialog = page.getByRole('dialog', { name: 'Refund tickets' });
      await dialog.getByRole('checkbox', { name: GA.name }).first().check();
      await expect(
        dialog.getByText('Service fee kept by TropTix')
      ).toBeVisible();
      await dialog.getByRole('button', { name: 'Refund $25.00' }).click();
      await expect(page.getByText('Refunded $25.00')).toBeVisible();
    });

    await test.step('The order shows the refund', async () => {
      await expect(page.getByText('Partially refunded').first()).toBeVisible();
      await expect(page.getByText('$25.00 refunded')).toBeVisible();
      await expect(page.getByText('Net paid')).toBeVisible();
    });

    await test.step('The database records one refunded ticket', async () => {
      expect(await getRefundForOrder(orderId)).toEqual({
        status: 'SUCCEEDED',
        amountCents: GA.priceCents,
        feeRefunded: false,
      });
      const statuses = Object.fromEntries(
        (await getTickets(orderId)).map((t) => [t.id, t.status])
      );
      expect(statuses).toEqual({
        [ticketIds[0]]: 'REFUNDED',
        [ticketIds[1]]: 'VALID',
      });
    });

    await test.step('The orders list marks the order', async () => {
      await page.goto(`/organizer/events/${event.id}/orders`);
      const row = page
        .getByRole('row')
        .filter({ hasText: 'Test Buyer' })
        .filter({ visible: true });
      await expect(row.getByText('Partially refunded')).toBeVisible();
      await expect(row.getByText('(1 refunded)')).toBeVisible();
    });
  } finally {
    await factory.cleanup();
    await signOut();
  }
});
