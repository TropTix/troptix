import { safeNextPath, signInHref } from './signInRedirect';

describe('safeNextPath', () => {
  it.each([
    ['/organizer/events', '/organizer/events'],
    ['/e/evt_1?code=VIP#tickets', '/e/evt_1?code=VIP#tickets'],
    ['orders', '/orders'],
    ['\\evil.example', '/evil.example'],
  ])('keeps the same-site path %s', (next, expected) => {
    expect(safeNextPath(next)).toBe(expected);
  });

  it.each([
    [null],
    [undefined],
    [''],
    ['//evil.example'],
    ['/\\evil.example'],
    ['https://evil.example/orders'],
    ['javascript:alert(1)'],
    ['/auth/signin'],
    ['/auth/callback?code=x'],
    ['/auth'],
  ])('falls back to / for %s', (next) => {
    expect(safeNextPath(next)).toBe('/');
  });
});

describe('signInHref', () => {
  it('carries a same-site path', () => {
    expect(signInHref('/orders?tab=past')).toBe(
      '/auth/signin?next=%2Forders%3Ftab%3Dpast'
    );
  });

  it('drops a next that leads nowhere useful', () => {
    expect(signInHref('/')).toBe('/auth/signin');
    expect(signInHref('//evil.example')).toBe('/auth/signin');
  });
});
