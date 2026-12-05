process.env.TZ = 'Europe/London';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DateTimeField } from './DateTimeField';

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

// 7:00 PM on Sat 15 Aug 2026 in Kingston is midnight UTC, 1:00 AM in London.
const KINGSTON_7PM = new Date('2026-08-16T00:00:00Z');

function render(onChange = jest.fn()) {
  act(() =>
    root.render(
      <DateTimeField
        value={KINGSTON_7PM}
        onChange={onChange}
        timeZone="America/Jamaica"
      />
    )
  );
  return onChange;
}

it('shows the venue clock, not the browser clock', () => {
  render();
  expect(container.textContent).toContain('Aug 15, 2026');
  expect(container.textContent).toContain('7:00 PM');
});

it('keeps 7:00 PM at the venue when another day is picked', () => {
  const onChange = render();
  act(() => container.querySelector('button')!.click());
  const day = Array.from(
    document.querySelectorAll('[role="grid"] button')
  ).find((b) => b.textContent === '20') as HTMLButtonElement;
  act(() => day.click());
  expect(onChange).toHaveBeenCalledWith(new Date('2026-08-21T00:00:00Z'));
});
