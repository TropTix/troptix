import { describe, expect, it } from 'vitest';
import { ticketRefundCents } from './organizer-refunds';

describe('ticketRefundCents', () => {
  // $45.00 with a passed fee of 8% × 4500 + 50 = 410.
  const passed = { subtotalCents: 4500, feesCents: 410 };
  // $50.00 with its fee absorbed: stored 0, derived 8% × 5000 + 50 = 450.
  const absorbed = { subtotalCents: 5000, feesCents: 0 };

  it('returns the ticket price and keeps a passed fee by default', () => {
    expect(ticketRefundCents(passed, false)).toBe(4500);
  });

  it('adds a passed fee when the fee is refunded', () => {
    expect(ticketRefundCents(passed, true)).toBe(4910);
  });

  it('keeps the derived fee out of an absorbed ticket by default', () => {
    expect(ticketRefundCents(absorbed, false)).toBe(4550);
  });

  it('returns the full price of an absorbed ticket when the fee is refunded', () => {
    expect(ticketRefundCents(absorbed, true)).toBe(5000);
  });

  it('never goes below zero on a cheap absorbed ticket', () => {
    // 8% × 50 + 50 = 54 > 50.
    expect(ticketRefundCents({ subtotalCents: 50, feesCents: 0 }, false)).toBe(
      0
    );
  });

  it('refunds nothing for a free ticket', () => {
    expect(ticketRefundCents({ subtotalCents: 0, feesCents: 0 }, true)).toBe(0);
  });
});
