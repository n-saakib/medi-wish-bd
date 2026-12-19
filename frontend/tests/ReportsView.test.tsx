// @vitest-environment jsdom
import { NextIntlClientProvider } from 'next-intl';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { SessionProvider } from '../src/auth/SessionProvider';
import { ApiError } from '../src/lib/api';
import { ReportsView } from '../src/reports/ReportsView';
import { deferred, restoredCustomer, restoredStaff } from './fakeApi';
import contract from './fixtures/mostSoldContract.json';
import { createSessionSource } from './renderWithSession';

// Ticket 50 U-50-F3 and U-50-F4: the Reports page against a fake authenticated session, with fake timers and a stubbed
// document.visibilityState (as CartView.test.tsx does). The client rules are in reports.test.ts; the browser journeys
// are in reportsPages.spec.ts and reportsRegression.spec.ts. Ticket 51 U-51-F2 adds the Download CSV button (its own
// state, the applied query, one download at a time, failure, 403 and 401 paths); `saveFile` is replaced, so no file is saved.
// Ticket 49 (E2E-49-04) adds the Most Sold card: the fake session routes by pathname, so the summary reads stay in `calls`,
// the CSV reads in `exports` and the one card read is counted in `mostSoldCalls`. The card's own states are in
// MostSoldCard.test.tsx.

const router = vi.hoisted(() => ({ replace: vi.fn() }));
const files = vi.hoisted(() => ({ saveFile: vi.fn() }));
vi.mock('../src/lib/catalogExport', () => ({ saveFile: files.saveFile }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/staff/reports' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });

const baseUrl = 'https://api.example.test';
const startsAt = '2026-12-16T04:41:07.000Z';
const figures = { ordersPlaced: 46, originalOrderValue: '58420.00', collected: '41905.00', refunded: '2140.00', netCollections: '39765.00' };
const zeroFigures = { ordersPlaced: 0, originalOrderValue: '0.00', collected: '0.00', refunded: '0.00', netCollections: '0.00' };
const negative = { ordersPlaced: 0, originalOrderValue: '0.00', collected: '0.00', refunded: '1040.00', netCollections: '-1040.00' };
const interval = 240_000;

type Figures = typeof figures;
type Answer = (query: URLSearchParams, call: number) => Response | Promise<Response>;

let calls: { search: string; at: number }[];
let exports: string[];
let mostSoldCalls: number;
let mostSoldAnswer: () => Response | Promise<Response>;
let answer: Answer;
let exportAnswer: (query: URLSearchParams) => Response | Promise<Response>;
let current: Figures;
let root: Root | undefined;
let container: HTMLElement;
let source: ReturnType<typeof createSessionSource>;

const dhakaToday = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const offset = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** A valid body for `query`, dated by the fake clock: presets resolve as the server does. */
function bodyFor(query: URLSearchParams, shown: Figures = current) {
  const period = query.get('period');
  const today = dhakaToday();
  const back = period === 'TODAY' ? 0 : period === 'LAST_7_DAYS' ? 6 : 29;
  return {
    period: period ?? 'CUSTOM', from: period ? offset(today, -back) : query.get('from'), to: period ? today : query.get('to'),
    timezone: 'Asia/Dhaka', asOf: new Date().toISOString(), ...shown,
  };
}
const ok: Answer = (query) => Response.json(bodyFor(query));
const csvName = 'medi-wish-report-20261117-20261216.csv';
const csvFile = (name = csvName) => new Response('\uFEFFperiod\r\n', { status: 200, headers: {
  'Content-Type': 'text/csv; charset=UTF-8', 'Content-Disposition': `attachment; filename="${name}"` } });
const failure = (status: number, code = 'INTERNAL_ERROR') => () => Response.json({ code, message: 'x', requestId: 'r' }, { status });

function hidden(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
}
const changeVisibility = (state: 'hidden' | 'visible') => act(async () => {
  hidden(state);
  document.dispatchEvent(new Event('visibilitychange'));
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date(startsAt));
  router.replace.mockClear();
  calls = [];
  exports = [];
  files.saveFile.mockClear();
  exportAnswer = () => csvFile();
  mostSoldCalls = 0;
  mostSoldAnswer = () => Response.json(contract.staff.calculated);
  answer = ok;
  current = figures;
  hidden('visible');
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  document.body.replaceChildren();
  delete (document as unknown as Record<string, unknown>).visibilityState;
  delete (document as unknown as Record<string, unknown>).hidden;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Lets promise chains finish without moving the fake clock. */
async function flush() {
  await act(async () => {
    for (let index = 0; index < 6; index += 1) {
      await vi.advanceTimersByTimeAsync(0);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  });
}
async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await flush();
}

async function mount(restored: unknown = restoredStaff) {
  source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restored),
    authenticatedFetch: async (path, _init, read) => {
      const url = new URL(path, baseUrl);
      if (url.pathname.endsWith('/export')) {
        exports.push(url.search);
        return read(await exportAnswer(url.searchParams));
      }
      if (url.pathname === '/api/staff/most-sold') {
        mostSoldCalls += 1;
        return read(await mostSoldAnswer());
      }
      expect(url.pathname).toBe('/api/staff/reports/summary');
      calls.push({ search: url.search, at: Date.now() });
      return read(await answer(url.searchParams, calls.length));
    },
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    // React 19's createElement typing requires the providers' children as a prop.
    // eslint-disable-next-line react/no-children-prop
    root!.render(createElement(NextIntlClientProvider, { locale: 'en', messages,
      // eslint-disable-next-line react/no-children-prop
      children: createElement(SessionProvider, { source, children: createElement(ReportsView) }) }));
  });
  await flush();
}

const text = () => container.textContent ?? '';
const buttons = () => [...container.querySelectorAll('button')];
const button = (name: string) => buttons().find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const tile = (label: string) => [...container.querySelectorAll('.kpi')].find((card) => card.textContent?.includes(label)) as HTMLElement;
const value = (label: string) => tile(label)?.querySelector('.value')?.textContent ?? null;
const hint = (label: string) => tile(label)?.querySelector('.delta')?.textContent ?? null;
const values = () => ['Orders placed', 'Original order value', 'Collected payments', 'Completed refunds', 'Net collections'].map(value);
const searches = () => calls.map((call) => call.search);
const input = (label: string) => [...container.querySelectorAll('label')].find((candidate) => candidate.textContent === label)
  ?.control as HTMLInputElement | null;
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await flush(); };
async function typeInto(field: HTMLInputElement, newValue: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(field, newValue); field.dispatchEvent(new Event('input', { bubbles: true })); });
}
/** Presses Show as the browser would: the form's submit event (the form is noValidate). */
async function pressShow() {
  const form = container.querySelector('form')!;
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
}
async function showRange(from: string, to: string) {
  await typeInto(input('From')!, from);
  await typeInto(input('To')!, to);
  await pressShow();
}
const problemText = (field: HTMLInputElement) => field.getAttribute('aria-describedby')?.split(' ')
  .map((id) => container.ownerDocument.getElementById(id)?.textContent ?? '').join(' ') ?? '';
const refreshAlert = () => container.querySelector('[role="status"]:not(:empty)') as HTMLElement | null;

describe('U-50-F3 Reports page', () => {
  it('shows a loading status, then the five figures for Last 30 days with the echoed range and the time', async () => {
    const held = deferred<Response>();
    answer = () => held.promise;
    await mount();
    expect(container.querySelector('h1')?.textContent).toBe('Reports');
    expect(text()).toContain('Aggregate order and money totals. No customer details or individual orders.');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Loading reports…');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(searches()).toEqual(['?period=LAST_30_DAYS']);

    await act(async () => held.resolve(Response.json(bodyFor(new URLSearchParams('period=LAST_30_DAYS')))));
    await flush();
    expect(container.querySelector('section[aria-label="Totals"]')).not.toBeNull();
    expect(values()).toEqual(['46', '৳58,420.00', '৳41,905.00', '৳2,140.00', '৳39,765.00']);
    expect(hint('Orders placed')).toBe('counted on placement date');
    expect(hint('Original order value')).toBe('before revisions');
    expect(hint('Collected payments')).toBe('on collection date');
    expect(hint('Completed refunds')).toBe('on completion date');
    expect(hint('Net collections')).toBe('not profit');
    expect(text()).toContain('17 Nov 2026 – 16 Dec 2026 · Asia/Dhaka · both dates included');
    expect(text()).toContain('Data as of 16 Dec 2026, 10:41 am');
    expect(text()).not.toContain('Loading reports');
  });

  it('marks the presets with aria-pressed, Last 30 days first', async () => {
    await mount();
    const pressed = Object.fromEntries(['Today', 'Last 7 days', 'Last 30 days', 'Custom']
      .map((name) => [name, button(name).getAttribute('aria-pressed')]));
    expect(pressed).toEqual({ Today: 'false', 'Last 7 days': 'false', 'Last 30 days': 'true', Custom: 'false' });
    const names = buttons().map((candidate) => candidate.textContent);
    expect(names, 'six buttons: Refresh, Download CSV and the four pills').toHaveLength(6);
    expect(names).toContain('Refresh');
    expect(names).toContain('Download CSV');
    expect(names.filter((name) => name !== 'Refresh' && name !== 'Download CSV'))
      .toEqual(['Today', 'Last 7 days', 'Last 30 days', 'Custom']);
  });

  it('shows zeros as figures, not an empty state, and no customer or breakdown content', async () => {
    current = zeroFigures;
    await mount();
    expect(values()).toEqual(['0', '৳0.00', '৳0.00', '৳0.00', '৳0.00']);
    // The Most Sold card (Ticket 49) is a table of its own; the totals section has no link or table.
    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(container.querySelectorAll('section[aria-label="Totals"] table')).toHaveLength(0);
    for (const absent of ['Collections by method', 'Orders by status']) {
      expect(text().toLowerCase()).not.toContain(absent.toLowerCase());
    }
  });

  it('groups a large count and an 11-digit amount', async () => {
    current = { ordersPlaced: 12345, originalOrderValue: '99999999999.00', collected: '99999999999.00', refunded: '0.00',
      netCollections: '99999999999.00' };
    await mount();
    expect(values()).toEqual(['12,345', '৳99,999,999,999.00', '৳99,999,999,999.00', '৳0.00', '৳99,999,999,999.00']);
  });

  it('shows a negative net with the U+2212 minus and the not-a-loss explanation', async () => {
    current = negative;
    await mount();
    expect(value('Net collections')).toBe('−৳1,040.00');
    expect(value('Net collections')!.codePointAt(0)).toBe(0x2212);
    expect(hint('Net collections')).toBe('Refunds exceeded collections in this period (not a loss figure).');
    expect(hint('Completed refunds')).toBe('on completion date');
  });

  it('shows the danger alert with Retry when the first load fails, focuses it, and recovers on Retry', async () => {
    answer = failure(503);
    await mount();
    const alert = container.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('Couldn\'t load the reports.');
    expect(document.activeElement).toBe(alert);
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(text()).not.toContain('Data as of');
    answer = ok;
    await click(button('Retry'));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(value('Orders placed')).toBe('46');
  });

  it('treats an answer whose echo differs from the request as a failure and shows no figures', async () => {
    answer = (query) => Response.json({ ...bodyFor(query), period: 'TODAY' });
    await mount();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Couldn\'t load the reports.');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
  });

  it('keeps the figures and the time, and shows a polite warning with Retry, when a refresh fails', async () => {
    await mount();
    const before = values();
    answer = failure(500);
    await click(button('Refresh'));
    const notice = refreshAlert()!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain('Showing data from 16 Dec 2026, 10:41 am.');
    expect(notice.textContent).toMatch(/Couldn.t refresh\./);
    expect(values()).toEqual(before);
    expect(text()).toContain('Data as of 16 Dec 2026, 10:41 am');
    answer = ok;
    await click(button('Retry'));
    expect(container.textContent).not.toMatch(/Couldn.t refresh/);
  });

  it.each([
    ['', false],
    [' while a scheduled read is in flight', true],
  ])('keeps focus on Retry during the read%s, then gives it to Refresh', async (_name, scheduled) => {
    await mount();
    // As in a browser, a disabled button cannot take focus; jsdom would let it.
    const refresh = button('Refresh');
    const focus = refresh.focus.bind(refresh);
    vi.spyOn(refresh, 'focus').mockImplementation(() => { if (!refresh.disabled) focus(); });
    answer = failure(500);
    await click(button('Refresh'));
    // Focus has moved on before any later read.
    await act(async () => refresh.blur());
    const held = deferred<Response>();
    // Both reads of the scheduled case share the answer, and a body is read once.
    answer = () => held.promise.then((response) => response.clone());
    if (scheduled) await advance(interval);
    const retry = button('Retry');
    await click(retry);
    expect(document.activeElement).toBe(retry);
    await act(async () => held.resolve(Response.json(bodyFor(new URLSearchParams('period=LAST_30_DAYS')))));
    await flush();
    expect(document.activeElement).toBe(refresh);
  });

  it('a 401 clears the totals and sends the visitor to sign-in', async () => {
    await mount();
    answer = () => { throw new ApiError('AUTHENTICATION_REQUIRED', 401); };
    await click(button('Refresh'));
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('a defensive 403 clears the totals, shows the access-denied alert and stops polling', async () => {
    await mount();
    answer = () => { throw new ApiError('ACCESS_DENIED', 403); };
    await click(button('Refresh'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('You don’t have permission to do that.');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    const count = calls.length;
    await advance(2 * interval + 1000);
    expect(calls).toHaveLength(count);
  });

  it('sends no request for a Customer and redirects to /account', async () => {
    await mount(restoredCustomer);
    expect(calls).toHaveLength(0);
    expect(router.replace).toHaveBeenCalledWith('/account');
    expect(container.querySelectorAll('.kpi')).toHaveLength(0);
  });

  it('sends no request when signed out and redirects to sign-in', async () => {
    await mount(null);
    expect(calls).toHaveLength(0);
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });
});

describe('U-50-F3 period changes', () => {
  it('another preset sends its name, clears the totals while it loads, and echoes the dates', async () => {
    await mount();
    const held = deferred<Response>();
    answer = () => held.promise;
    await click(button('Today'));
    expect(searches().at(-1)).toBe('?period=TODAY');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Loading reports…');
    expect(button('Today').getAttribute('aria-pressed')).toBe('true');
    await act(async () => held.resolve(Response.json(bodyFor(new URLSearchParams('period=TODAY'), negative))));
    await flush();
    expect(value('Net collections')).toBe('−৳1,040.00');
    expect(text()).toContain('16 Dec 2026 – 16 Dec 2026 · Asia/Dhaka · both dates included');
  });

  it('sends the three preset names and never computes a date', async () => {
    await mount();
    await click(button('Last 7 days'));
    await click(button('Today'));
    await click(button('Last 30 days'));
    expect(searches()).toEqual(['?period=LAST_30_DAYS', '?period=LAST_7_DAYS', '?period=TODAY', '?period=LAST_30_DAYS']);
  });

  it('pressing Custom only opens the form: no request, previous totals and echo kept, From and To prefilled', async () => {
    await mount();
    await click(button('Custom'));
    expect(calls).toHaveLength(1);
    expect(button('Custom').getAttribute('aria-pressed')).toBe('true');
    expect(values()[0]).toBe('46');
    expect(text()).toContain('17 Nov 2026 – 16 Dec 2026 · Asia/Dhaka · both dates included');
    expect(input('From')!.value).toBe('2026-11-17');
    expect(input('To')!.value).toBe('2026-12-16');
    expect(input('From')!.type).toBe('date');
    expect(input('To')!.max).toBe('2026-12-16');
    expect(container.querySelector('form')?.noValidate).toBe(true);
  });

  it('pressing the current preset after opening Custom only closes the form and sends nothing', async () => {
    await mount();
    await click(button('Custom'));
    await click(button('Last 30 days'));
    expect(calls).toHaveLength(1);
    expect(input('From')).toBeFalsy();
    expect(button('Last 30 days').getAttribute('aria-pressed')).toBe('true');
    expect(button('Custom').getAttribute('aria-pressed')).toBe('false');
    expect(values()[0]).toBe('46');
  });

  it('Show sends the two dates, clears the totals while loading, and echoes the custom range', async () => {
    await mount();
    await click(button('Custom'));
    const held = deferred<Response>();
    answer = () => held.promise;
    await showRange('2026-12-08', '2026-12-10');
    expect(searches().at(-1)).toBe('?from=2026-12-08&to=2026-12-10');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    await act(async () => held.resolve(Response.json(bodyFor(new URLSearchParams('from=2026-12-08&to=2026-12-10'), zeroFigures))));
    await flush();
    expect(values()).toEqual(['0', '৳0.00', '৳0.00', '৳0.00', '৳0.00']);
    expect(text()).toContain('8 Dec 2026 – 10 Dec 2026 · Asia/Dhaka · both dates included');
    expect(button('Custom').getAttribute('aria-pressed')).toBe('true');
  });

  it('Show with the same range as the one shown still reloads and clears the totals', async () => {
    await mount();
    await click(button('Custom'));
    const held = deferred<Response>();
    answer = () => held.promise;
    await pressShow();
    expect(searches().at(-1)).toBe('?from=2026-11-17&to=2026-12-16');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
  });

  it.each([
    ['', '2026-12-10', 'Choose both dates.'],
    ['2026-12-10', '', 'Choose both dates.'],
    ['2026-12-10', '2026-12-09', 'The start date must be on or before the end date.'],
    ['2026-12-10', '2026-12-17', 'Choose dates up to today.'],
    ['2025-12-15', '2026-12-16', 'Choose at most 366 days.'],
  ])('sends nothing for From %s To %s and shows "%s" linked by aria-describedby', async (from, to, message) => {
    await mount();
    await click(button('Custom'));
    await typeInto(input('From')!, from);
    await typeInto(input('To')!, to);
    await pressShow();
    expect(calls).toHaveLength(1);
    const linked = [input('From')!, input('To')!].map(problemText);
    expect(linked.some((described) => described.includes(message)), 'a field is described by the error').toBe(true);
    expect(text()).toContain(message);
    expect(values()[0], 'the previous totals stay').toBe('46');
    const focused = document.activeElement as HTMLInputElement;
    expect(focused.tagName, 'focus moves to a field with the error').toBe('INPUT');
    expect(problemText(focused)).toContain(message);
  });

  it('a corrected range after an error sends and clears the error', async () => {
    await mount();
    await click(button('Custom'));
    await showRange('2026-12-10', '2026-12-09');
    expect(text()).toContain('The start date must be on or before the end date.');
    await showRange('2026-12-09', '2026-12-10');
    expect(searches().at(-1)).toBe('?from=2026-12-09&to=2026-12-10');
    expect(text()).not.toContain('The start date must be on or before the end date.');
  });

  it('judges "up to today" by the Dhaka date, not the machine zone', async () => {
    vi.setSystemTime(new Date('2026-12-16T18:00:30.000Z'));
    await mount();
    await click(button('Custom'));
    expect(input('To')!.max, 'Dhaka is already on the 17th').toBe('2026-12-17');
    await showRange('2026-12-17', '2026-12-17');
    expect(searches().at(-1)).toBe('?from=2026-12-17&to=2026-12-17');
  });

  it('a server 400 shows "Check the dates and try again.", no totals, and no scheduled read', async () => {
    await mount();
    await click(button('Custom'));
    answer = failure(400, 'INVALID_REQUEST');
    await showRange('2026-12-10', '2026-12-16');
    expect(text()).toContain('Check the dates and try again.');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    const count = calls.length;
    await advance(3 * interval);
    expect(calls, 'no scheduled read repeats a 400').toHaveLength(count);
    answer = ok;
    await click(button('Today'));
    expect(text()).not.toContain('Check the dates and try again.');
    expect(value('Orders placed')).toBe('46');
  });
});

describe('E2E-49-04 Most Sold card on the Reports page', () => {
  const card = () => container.querySelector('section[aria-labelledby="most-sold-title"]') as HTMLElement | null;
  const cardText = () => card()?.textContent ?? '';

  it('is read once on mount, after the staff session, with one GET and no query string', async () => {
    await mount();
    expect(mostSoldCalls).toBe(1);
    expect(card()).not.toBeNull();
    expect(card()?.querySelector('h2')?.textContent).toBe('Most Sold');
    expect(cardText()).toContain('rolling 30 days · nightly · delivered, paid, kept');
    expect(cardText()).toContain('Calculated 20 Dec 2026, 3:00 am · orders placed 20 Nov 2026 – 19 Dec 2026 · Asia/Dhaka');
    const rows = [...card()!.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows).toEqual([['1', 'Paracetin 500', 'Strip of 10', '1,242'], ['2', 'Salbutamol Syrup', 'Bottle 100 ml', '42'],
      ['3', 'Oral Saline', 'Pack of 20', '42']]);
    expect([...card()!.querySelectorAll('th[scope="col"]')].map((cell) => cell.textContent)).toEqual(['#', 'Product', 'Sale unit', 'Units']);
    expect(searches()).toEqual(['?period=LAST_30_DAYS']);
  });

  it('is not read for a Customer, who is sent away before any staff read', async () => {
    await mount(restoredCustomer);
    expect(mostSoldCalls).toBe(0);
    expect(card()).toBeNull();
  });

  it('is not part of the 240 s refresh: the summary reads again while the card is read once', async () => {
    await mount();
    await advance(interval);
    await advance(interval);
    expect(calls).toHaveLength(3);
    expect(mostSoldCalls).toBe(1);
  });

  it('is not read again by Refresh or by changing the period', async () => {
    await mount();
    await click(button('Refresh'));
    await click(button('Last 7 days'));
    expect(calls.length).toBeGreaterThan(1);
    expect(mostSoldCalls).toBe(1);
  });

  it('shows the never-calculated message with no table', async () => {
    mostSoldAnswer = () => Response.json(contract.staff.neverCalculated);
    await mount();
    expect(cardText()).toContain('Not calculated yet. Most Sold is calculated nightly.');
    expect(card()!.querySelectorAll('table')).toHaveLength(0);
    expect(cardText()).not.toContain('Calculated ');
  });

  it('shows the empty message with the freshness line and no table', async () => {
    mostSoldAnswer = () => Response.json(contract.staff.empty);
    await mount();
    expect(cardText()).toContain('No paid, delivered sales in this period.');
    expect(cardText()).toContain('orders placed 20 Nov 2026 – 19 Dec 2026');
    expect(card()!.querySelectorAll('table')).toHaveLength(0);
  });

  it('shows a failure in the card only, keeps the totals, takes no focus and retries once per press', async () => {
    mostSoldAnswer = failure(500);
    await mount();
    expect(values()).toEqual(['46', '৳58,420.00', '৳41,905.00', '৳2,140.00', '৳39,765.00']);
    const alert = card()!.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain("Couldn't load Most Sold.");
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(document.activeElement).not.toBe(alert);
    expect(card()!.querySelectorAll('table')).toHaveLength(0);
    mostSoldAnswer = () => Response.json(contract.staff.calculated);
    await click(card()!.querySelector('button') as HTMLButtonElement);
    expect(mostSoldCalls).toBe(2);
    expect(card()!.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(card()!.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows the access-denied message in the card for a 403, with the totals still shown', async () => {
    mostSoldAnswer = failure(403, 'ACCESS_DENIED');
    await mount();
    expect(cardText()).toContain(messages.errors.accessDenied);
    expect(cardText()).not.toContain('ACCESS_DENIED');
    expect(value('Orders placed')).toBe('46');
  });

  it('treats a body that fails the projection as a failure in the card', async () => {
    mostSoldAnswer = () => Response.json({ ...contract.staff.calculated, items: contract.staff.calculated.items.slice().reverse() });
    await mount();
    expect(card()!.querySelector('[role="alert"]')?.textContent).toContain("Couldn't load Most Sold.");
    expect(card()!.querySelectorAll('table')).toHaveLength(0);
  });
});

describe('U-50-F3 Refresh and overlapping reads', () => {
  it('disables Refresh with aria-busy while a read runs, so a second press sends no second read', async () => {
    await mount();
    const held = deferred<Response>();
    answer = () => held.promise;
    const refresh = button('Refresh');
    await click(refresh);
    expect(calls).toHaveLength(2);
    expect(refresh.disabled).toBe(true);
    expect(refresh.getAttribute('aria-busy')).toBe('true');
    await act(async () => { refresh.click(); });
    await flush();
    expect(calls).toHaveLength(2);
    await act(async () => held.resolve(Response.json(bodyFor(new URLSearchParams('period=LAST_30_DAYS')))));
    await flush();
    expect(refresh.disabled).toBe(false);
    expect(refresh.getAttribute('aria-busy')).not.toBe('true');
  });

  it('keeps focus on Refresh when it had focus as the load began', async () => {
    await mount();
    const held = deferred<Response>();
    answer = () => held.promise;
    await click(button('Refresh'));
    await act(async () => held.resolve(Response.json(bodyFor(new URLSearchParams('period=LAST_30_DAYS')))));
    await flush();
    expect(document.activeElement).toBe(button('Refresh'));
  });

  it('applies only the latest load: an older answer arriving later never replaces the newer figures', async () => {
    await mount();
    const week = deferred<Response>();
    const today = deferred<Response>();
    answer = (query) => (query.get('period') === 'LAST_7_DAYS' ? week.promise : today.promise);
    await click(button('Last 7 days'));
    await click(button('Today'));
    await act(async () => today.resolve(Response.json(bodyFor(new URLSearchParams('period=TODAY'), negative))));
    await flush();
    expect(value('Net collections')).toBe('−৳1,040.00');
    await act(async () => week.resolve(Response.json(bodyFor(new URLSearchParams('period=LAST_7_DAYS'), zeroFigures))));
    await flush();
    expect(value('Net collections'), 'the superseded answer was delivered and ignored').toBe('−৳1,040.00');
    expect(text()).toContain('16 Dec 2026 – 16 Dec 2026');
    expect(button('Today').getAttribute('aria-pressed')).toBe('true');
  });

  it('applies only the latest load when the older answer fails after the newer one succeeded', async () => {
    await mount();
    const week = deferred<Response>();
    answer = (query) => (query.get('period') === 'LAST_7_DAYS' ? week.promise : Response.json(bodyFor(query, negative)));
    await click(button('Last 7 days'));
    await click(button('Today'));
    await act(async () => week.resolve(Response.json({ code: 'INTERNAL_ERROR', message: 'x', requestId: 'r' }, { status: 500 })));
    await flush();
    expect(value('Net collections')).toBe('−৳1,040.00');
    expect(container.textContent).not.toMatch(/Couldn.t/);
  });
});

describe('U-50-F4 schedule and visibility', () => {
  it('reads again every 240 s while visible, from the start of the previous attempt', async () => {
    await mount();
    expect(calls).toHaveLength(1);
    await advance(interval - 1000);
    expect(calls).toHaveLength(1);
    await advance(1000);
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBe(interval);
    await advance(interval);
    expect(calls).toHaveLength(3);
    expect(calls[2].at - calls[1].at).toBe(interval);
  });

  it('counts the 240 s from the start of a slow attempt, not from its end', async () => {
    await mount();
    const held = deferred<Response>();
    answer = () => held.promise;
    await advance(interval);
    expect(calls).toHaveLength(2);
    await advance(5_000);
    await act(async () => held.resolve(Response.json(bodyFor(new URLSearchParams('period=LAST_30_DAYS')))));
    await flush();
    answer = ok;
    await advance(interval - 5_000);
    expect(calls).toHaveLength(3);
    expect(calls[2].at - calls[1].at).toBe(interval);
  });

  it('a manual Refresh restarts the schedule', async () => {
    await mount();
    await advance(100_000);
    await click(button('Refresh'));
    expect(calls).toHaveLength(2);
    await advance(interval - 1000);
    expect(calls).toHaveLength(2);
    await advance(1000);
    expect(calls).toHaveLength(3);
  });

  it('sends nothing while hidden, even after 30 minutes', async () => {
    await mount();
    await changeVisibility('hidden');
    await advance(30 * 60_000);
    expect(calls).toHaveLength(1);
  });

  it('on becoming visible when due, reads once at once', async () => {
    await mount();
    await changeVisibility('hidden');
    await advance(30 * 60_000);
    await changeVisibility('visible');
    await flush();
    expect(calls).toHaveLength(2);
    await advance(interval - 1000);
    expect(calls).toHaveLength(2);
    await advance(1000);
    expect(calls).toHaveLength(3);
  });

  it('on becoming visible when not due, reads at the remainder', async () => {
    await mount();
    await advance(100_000);
    await changeVisibility('hidden');
    await advance(50_000);
    await changeVisibility('visible');
    await flush();
    expect(calls).toHaveLength(1);
    await advance(interval - 150_000 - 1000);
    expect(calls).toHaveLength(1);
    await advance(1000);
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBe(interval);
  });

  it('waits to make the first read while the tab is hidden, and reads when it is shown', async () => {
    hidden('hidden');
    await mount();
    expect(calls).toHaveLength(0);
    await changeVisibility('visible');
    await flush();
    expect(calls).toHaveLength(1);
    expect(value('Orders placed')).toBe('46');
  });

  it('lets a read in flight finish while hidden and applies its answer', async () => {
    await mount();
    const held = deferred<Response>();
    answer = () => held.promise;
    await advance(interval);
    await changeVisibility('hidden');
    await act(async () => held.resolve(Response.json(bodyFor(new URLSearchParams('period=LAST_30_DAYS'), negative))));
    await flush();
    expect(value('Net collections')).toBe('−৳1,040.00');
    expect(calls).toHaveLength(2);
  });

  it('after a failed refresh the next scheduled attempt still runs, and its success clears the alert', async () => {
    await mount();
    answer = failure(503);
    await advance(interval);
    expect(container.textContent).toMatch(/Couldn.t refresh\. Showing data from 16 Dec 2026, 10:41 am\./);
    expect(text()).toContain('Data as of 16 Dec 2026, 10:41 am');
    answer = (query) => Response.json(bodyFor(query, negative));
    await advance(interval);
    expect(calls).toHaveLength(3);
    expect(container.textContent).not.toMatch(/Couldn.t refresh/);
    expect(value('Net collections')).toBe('−৳1,040.00');
    expect(text()).toContain('Data as of 16 Dec 2026, 10:49 am');
  });

  it('clears its timer and listener on unmount', async () => {
    await mount();
    await act(async () => root!.unmount());
    root = undefined;
    await advance(10 * interval);
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(calls).toHaveLength(1);
  });
});

describe('U-51-F2 Download CSV', () => {
  const text51 = messages.staffReports;
  const download = () => button('Download CSV');
  const downloadAlert = () => [...container.querySelectorAll('[role="alert"]')]
    .find((alert) => alert.textContent?.includes(text51.downloadFailed)) as HTMLElement | undefined;

  it('is present but disabled before totals and after a first-load failure, and enabled with totals', async () => {
    const held = deferred<Response>();
    answer = () => held.promise;
    await mount();
    expect(download().disabled, 'no totals yet').toBe(true);
    await act(async () => held.resolve(Response.json(bodyFor(new URLSearchParams('period=LAST_30_DAYS')))));
    await flush();
    expect(download().disabled).toBe(false);
    expect(download().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('stays disabled when the first load failed, and while another period loads', async () => {
    answer = failure(503);
    await mount();
    expect(download().disabled).toBe(true);
    answer = ok;
    await click(button('Retry'));
    expect(download().disabled).toBe(false);
    const held = deferred<Response>();
    answer = () => held.promise;
    await click(button('Today'));
    expect(download().disabled, 'the totals of the new period are not shown yet').toBe(true);
  });

  it('takes its texts from the messages file: the label, the failure alert and the hint', async () => {
    await mount();
    expect(download().textContent).toBe(text51.download);
    expect(text()).toContain(text51.csvHint);
    expect(container.querySelector('.hint')?.textContent).toBe(text51.csvHint);
    exportAnswer = failure(500);
    await click(download());
    expect(downloadAlert()?.textContent).toBe(text51.downloadFailed);
  });

  it('exports the applied query, never Custom dates that were typed but not shown', async () => {
    await mount();
    await click(button('Custom'));
    await typeInto(input('From')!, '2026-12-01');
    await typeInto(input('To')!, '2026-12-02');
    await click(download());
    expect(exports).toEqual(['?period=LAST_30_DAYS']);
    await showRange('2026-12-08', '2026-12-10');
    await click(download());
    expect(exports.at(-1)).toBe('?from=2026-12-08&to=2026-12-10');
  });

  it('saves the file under the server name with the blob, and shows no message and no extra read', async () => {
    await mount();
    await click(download());
    expect(files.saveFile).toHaveBeenCalledTimes(1);
    const [blob, name] = files.saveFile.mock.calls[0] as [Blob, string];
    expect(name).toBe(csvName);
    expect([...new Uint8Array(await blob.arrayBuffer()).subarray(0, 3)], 'the BOM is kept').toEqual([0xef, 0xbb, 0xbf]);
    expect(downloadAlert()).toBeUndefined();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(searches(), 'the download is not a summary read').toEqual(['?period=LAST_30_DAYS']);
    expect(values()[0]).toBe('46');
  });

  it('is disabled and busy while it runs, so a second press sends nothing, then returns focus', async () => {
    await mount();
    const held = deferred<Response>();
    exportAnswer = () => held.promise;
    const target = download();
    await click(target);
    // As in a browser, a disabled button loses focus.
    await act(async () => target.blur());
    expect(target.disabled).toBe(true);
    expect(target.getAttribute('aria-busy')).toBe('true');
    await act(async () => { target.click(); });
    await flush();
    expect(exports).toHaveLength(1);
    await act(async () => held.resolve(csvFile()));
    await flush();
    expect(files.saveFile).toHaveBeenCalledTimes(1);
    expect(target.disabled).toBe(false);
    expect(target.getAttribute('aria-busy')).not.toBe('true');
    expect(document.activeElement, 'focus is back on the button').toBe(target);
  });

  it('shows its own alert with focus on a failure, keeps the totals and the time, and sends no extra read', async () => {
    await mount();
    const before = values();
    exportAnswer = failure(500);
    await click(download());
    const alert = downloadAlert()!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(document.activeElement).toBe(alert);
    expect(values()).toEqual(before);
    expect(text()).toContain('Data as of 16 Dec 2026, 10:41 am');
    expect(searches()).toEqual(['?period=LAST_30_DAYS']);
    expect(files.saveFile).not.toHaveBeenCalled();
    expect(download().disabled, 'the button is the retry').toBe(false);
    expect(buttons().map((candidate) => candidate.textContent)).not.toContain('Retry');
  });

  it.each([
    ['a 400', failure(400, 'INVALID_REQUEST')], ['a network failure', () => { throw new ApiError('REQUEST_FAILED', 0); }],
    ['a non-CSV 200', () => Response.json({}, { status: 200 })],
  ])('treats %s as the same failure', async (_name, failed) => {
    await mount();
    exportAnswer = failed;
    await click(download());
    expect(downloadAlert()).toBeDefined();
    expect(values()[0]).toBe('46');
  });

  it('shows the alert again, with focus, when a retry fails too, and clears it when the retry starts', async () => {
    await mount();
    exportAnswer = failure(500);
    await click(download());
    const first = downloadAlert()!;
    await act(async () => first.blur());
    const held = deferred<Response>();
    exportAnswer = () => held.promise;
    await click(download());
    expect(downloadAlert(), 'cleared when the next download starts').toBeUndefined();
    await act(async () => held.resolve(Response.json({ code: 'INTERNAL_ERROR', message: 'x', requestId: 'r' }, { status: 500 })));
    await flush();
    const second = downloadAlert()!;
    expect(second).not.toBe(first);
    expect(document.activeElement, 'focus moves to the new alert').toBe(second);
  });

  it('clears the alert on a successful retry and on a period change', async () => {
    await mount();
    exportAnswer = failure(500);
    await click(download());
    exportAnswer = () => csvFile();
    await click(download());
    expect(downloadAlert()).toBeUndefined();
    exportAnswer = failure(500);
    await click(download());
    expect(downloadAlert()).toBeDefined();
    await click(button('Today'));
    expect(downloadAlert()).toBeUndefined();
  });

  it('coexists with the refresh warning: both show and neither replaces the other', async () => {
    await mount();
    answer = failure(500);
    await click(button('Refresh'));
    exportAnswer = failure(500);
    await click(download());
    expect(refreshAlert()?.textContent).toMatch(/Couldn.t refresh\./);
    expect(downloadAlert()).toBeDefined();
    expect(buttons().map((candidate) => candidate.textContent)).toContain('Retry');
  });

  it('a 403 starts the existing read, whose 403 clears the totals and stops polling', async () => {
    await mount();
    exportAnswer = () => { throw new ApiError('ACCESS_DENIED', 403); };
    answer = () => { throw new ApiError('ACCESS_DENIED', 403); };
    await click(download());
    expect(calls, 'the existing read ran once more').toHaveLength(2);
    expect(downloadAlert()).toBeUndefined();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('You don’t have permission to do that.');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(download().disabled).toBe(true);
    await advance(2 * interval + 1000);
    expect(calls).toHaveLength(2);
    expect(files.saveFile).not.toHaveBeenCalled();
  });

  it('a 401 ends the session as in Ticket 50: no download alert, no totals, sign-in', async () => {
    await mount();
    exportAnswer = () => { throw new ApiError('AUTHENTICATION_REQUIRED', 401); };
    await click(download());
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(downloadAlert()).toBeUndefined();
    expect(files.saveFile).not.toHaveBeenCalled();
  });

  it('an answer after a period change is saved under its own file name and leaves the screen alone', async () => {
    await mount();
    const held = deferred<Response>();
    exportAnswer = () => held.promise;
    await click(download());
    await click(button('Today'));
    expect(searches()).toEqual(['?period=LAST_30_DAYS', '?period=TODAY']);
    await act(async () => held.resolve(csvFile('medi-wish-report-20261117-20261216.csv')));
    await flush();
    expect(files.saveFile).toHaveBeenCalledTimes(1);
    expect(files.saveFile.mock.calls[0][1]).toBe('medi-wish-report-20261117-20261216.csv');
    expect(exports).toEqual(['?period=LAST_30_DAYS']);
    expect(searches(), 'no read was caused by the download').toEqual(['?period=LAST_30_DAYS', '?period=TODAY']);
    expect(button('Today').getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('16 Dec 2026 – 16 Dec 2026');
    expect(downloadAlert()).toBeUndefined();
  });

  it('still saves the file when the answer arrives after unmount', async () => {
    await mount();
    const held = deferred<Response>();
    exportAnswer = () => held.promise;
    await click(download());
    await act(async () => root!.unmount());
    root = undefined;
    await act(async () => held.resolve(csvFile()));
    await flush();
    expect(files.saveFile).toHaveBeenCalledTimes(1);
  });

  it('starts no read, and so no polling, when a 403 arrives after unmount', async () => {
    await mount();
    const held = deferred<Response>();
    exportAnswer = () => held.promise;
    await click(download());
    await act(async () => root!.unmount());
    root = undefined;
    await act(async () => held.resolve(Response.json({ code: 'ACCESS_DENIED', message: 'x', requestId: 'r' }, { status: 403 })));
    await flush();
    await advance(3 * interval);
    expect(calls, 'only the first load').toHaveLength(1);
    expect(files.saveFile).not.toHaveBeenCalled();
  });

  it('does not restart the 240 s schedule', async () => {
    await mount();
    await advance(100_000);
    await click(download());
    expect(files.saveFile).toHaveBeenCalledTimes(1);
    await advance(interval - 100_000 - 1000);
    expect(calls).toHaveLength(1);
    await advance(1000);
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBe(interval);
  });

  it('shows a late failure after a period change, and the next period change clears it', async () => {
    await mount();
    const held = deferred<Response>();
    exportAnswer = () => held.promise;
    await click(download());
    await click(button('Today'));
    await act(async () => held.resolve(Response.json({ code: 'INTERNAL_ERROR', message: 'x', requestId: 'r' }, { status: 500 })));
    await flush();
    expect(downloadAlert()).toBeDefined();
    expect(button('Today').getAttribute('aria-pressed')).toBe('true');
    await click(button('Last 7 days'));
    expect(downloadAlert()).toBeUndefined();
  });

  it.each([[403, 'You don’t have permission to do that.'], [400, null]])(
    'a read that clears the totals with a %s also clears a stale download alert', async (status, message) => {
      await mount();
      exportAnswer = failure(500);
      await click(download());
      expect(downloadAlert()).toBeDefined();
      answer = failure(status, status === 403 ? 'ACCESS_DENIED' : 'INVALID_REQUEST');
      await click(button('Refresh'));
      expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
      expect(downloadAlert()).toBeUndefined();
      if (message) expect(container.querySelector('[role="alert"]')?.textContent).toContain(message);
    });

  it('puts Download CSV after Refresh in the page head, before the period pills', async () => {
    await mount();
    expect(buttons().map((candidate) => candidate.textContent))
      .toEqual(['Refresh', 'Download CSV', 'Today', 'Last 7 days', 'Last 30 days', 'Custom']);
    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(container.querySelectorAll('section[aria-label="Totals"] table')).toHaveLength(0);
  });
});
