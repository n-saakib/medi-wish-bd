// @vitest-environment jsdom
import { NextIntlClientProvider } from 'next-intl';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { SessionProvider } from '../src/auth/SessionProvider';
import { DashboardView } from '../src/dashboard/DashboardView';
import { ApiError } from '../src/lib/api';
import { adminUser, deferred, restoredCustomer, restoredStaff } from './fakeApi';
import contract from './fixtures/workQueuesContract.json';
import { createSessionSource } from './renderWithSession';

// Ticket 48 U-F2 (impl 11.1) with the e2e plan's section 7 additions: the Dashboard against a fake authenticated session, with
// fake timers and a stubbed document.visibilityState (as ReportsView.test.tsx does). The client rules are in workQueues.test.ts;
// the browser journeys are in dashboardPages.spec.ts and dashboardRegression.spec.ts.

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/staff/dashboard' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });

const startsAt = '2026-12-19T04:41:07.123Z';
const interval = 30_000;
const populated = contract.success.populated;
const restoredModerator = { user: { ...adminUser, role: 'MODERATOR' as const }, staff: true } as const;

type Body = typeof populated;
type Answer = (call: number) => Response | Promise<Response>;

let calls: { path: string; at: number }[];
let answer: Answer;
let root: Root | undefined;
let container: HTMLElement;
let source: ReturnType<typeof createSessionSource>;

/** A valid body as of the fake clock, with `change` applied to a copy of the C2 example. */
function bodyNow(change: (body: Body) => void = () => undefined): Body {
  const body = JSON.parse(JSON.stringify(populated)) as Body;
  body.asOf = new Date().toISOString();
  change(body);
  return body;
}
const ok: Answer = () => Response.json(bodyNow());
const failure = (status: number, code = 'INTERNAL_ERROR') => () => Response.json({ code, message: 'x', requestId: 'r' }, { status });
const respond = (body: Body) => Response.json(body);

function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
}
const changeVisibility = (state: 'hidden' | 'visible') => act(async () => {
  setVisibility(state);
  document.dispatchEvent(new Event('visibilitychange'));
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date(startsAt));
  router.replace.mockClear();
  calls = [];
  answer = ok;
  setVisibility('visible');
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
      calls.push({ path, at: Date.now() });
      return read(await answer(calls.length));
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
      children: createElement(SessionProvider, { source, children: createElement(DashboardView) }) }));
  });
  await flush();
}

const text = () => container.textContent ?? '';
const buttons = () => [...container.querySelectorAll('button')];
const button = (name: string) => buttons().find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const section = (label: string) => container.querySelector(`section[aria-label="${label}"]`) as HTMLElement;
const tile = (label: string) => [...container.querySelectorAll('.kpi')].find((card) => card.querySelector('.label')?.textContent === label) as HTMLElement;
const value = (label: string) => tile(label)?.querySelector('.value')?.textContent ?? null;
const oldest = (label: string) => tile(label)?.querySelector('.delta')?.textContent ?? null;
const labelsIn = (name: string) => [...section(name).querySelectorAll('.kpi .label')].map((label) => label.textContent);
const values = () => [...container.querySelectorAll('.kpi .value')].map((cell) => cell.textContent);
const freshness = () => container.querySelector('.freshness') as HTMLElement | null;
const warning = () => container.querySelector('[role="status"]:not(:empty)') as HTMLElement | null;
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await flush(); };
const waitingRows = () => [...container.querySelectorAll('table[aria-label], table')].find((table) =>
  table.querySelector('caption')?.textContent === 'Waiting time by queue')?.querySelectorAll('tbody tr') ?? [];
const waitingTable = () => [...container.querySelectorAll('table')].find((table) => table.querySelector('caption')?.textContent === 'Waiting time by queue')!;
const rowCells = (row: Element) => [...row.children].map((cell) => cell.textContent);
const loadTable = () => container.querySelector('details table') as HTMLTableElement | null;

describe('U-F2 Dashboard page', () => {
  it('shows a loading status, then the ten tiles in two labelled sections with the time of the figures', async () => {
    const held = deferred<Response>();
    answer = () => held.promise;
    await mount();
    expect(container.querySelector('h1')?.textContent).toBe('Dashboard');
    expect(text()).toContain('Current work waiting for staff, whenever it was placed.');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Loading dashboard…');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(calls.map((call) => call.path)).toEqual(['/api/staff/work-queues']);

    await act(async () => held.resolve(respond(bodyNow((body) => { body.asOf = populated.asOf; }))));
    await flush();
    expect(labelsIn('Orders in progress')).toEqual(['Placed', 'Confirmed', 'Ready for delivery', 'Out for delivery', 'Failed delivery']);
    expect(labelsIn('Needs action')).toEqual(['Review', 'Cash to record', 'Refunds to review', 'Refunds to send', 'Failed messages']);
    expect(section('Orders in progress').className).toContain('grid-5');
    expect(section('Needs action').className).toContain('grid-5');
    expect(values()).toEqual(['12', '6', '8', '9', '2', '5', '3', '0', '1', '3']);
    expect(oldest('Placed')).toBe('Oldest 6 h');
    expect(oldest('Confirmed')).toBe('Oldest 1 d 19 h');
    expect(oldest('Ready for delivery')).toBe('Oldest 1 d 17 h');
    expect(oldest('Out for delivery')).toBe('Oldest 2 d 20 h');
    expect(oldest('Failed delivery')).toBe('Oldest 3 d 18 h');
    expect(oldest('Review')).toBe('Oldest 3 h');
    expect(oldest('Cash to record')).toBe('Oldest 46 d 22 h');
    expect(oldest('Refunds to review'), 'a queue of 0 has no Oldest hint').toBeNull();
    expect(oldest('Refunds to send')).toBe('Oldest 16 h');
    expect(oldest('Failed messages'), 'Failed messages is not aged').toBeNull();
    expect(freshness()?.textContent).toBe('Updated 19 Dec 2026, 10:41 am');
    expect(freshness()?.className).not.toContain('is-stale');
    expect(text()).not.toContain('Loading dashboard');
  });

  it('writes the age from asOf minus oldestSince, so an oldestSince just after asOf reads "under 1 min"', async () => {
    answer = () => respond(bodyNow((body) => {
      body.queues[0].oldestSince = new Date(Date.parse(body.asOf) + 7).toISOString();
      body.queues[1].oldestSince = new Date(Date.parse(body.asOf) - 59_000).toISOString();
      body.queues[2].oldestSince = new Date(Date.parse(body.asOf) - 60_000).toISOString();
      body.queues[3].oldestSince = new Date(Date.parse(body.asOf) - 59 * 60_000).toISOString();
      body.queues[4].oldestSince = new Date(Date.parse(body.asOf) - 23 * 3_600_000 - 59 * 60_000).toISOString();
      body.queues[5].oldestSince = new Date(Date.parse(body.asOf) - 24 * 3_600_000).toISOString();
      body.queues[6].oldestSince = new Date(Date.parse(body.asOf) - 400 * 86_400_000).toISOString();
    }));
    await mount();
    expect(['Placed', 'Confirmed', 'Ready for delivery', 'Out for delivery', 'Failed delivery', 'Review', 'Cash to record'].map(oldest)).toEqual([
      'Oldest under 1 min', 'Oldest under 1 min', 'Oldest 1 min', 'Oldest 59 min', 'Oldest 23 h', 'Oldest 1 d 0 h', 'Oldest 400 d 0 h']);
  });

  it('shows the time of the figures from asOf, not from the device clock', async () => {
    answer = () => respond(bodyNow((body) => { body.asOf = '2026-12-19T05:03:00.456Z'; }));
    await mount();
    expect(freshness()?.textContent).toBe('Updated 19 Dec 2026, 11:03 am');
  });

  it('links nine tiles to their Orders tab, leaves Out for delivery unlinked, and never links to /admin', async () => {
    await mount();
    const links = [...container.querySelectorAll('a.kpi')];
    expect(links).toHaveLength(9);
    expect(links.map((link) => [link.querySelector('.label')?.textContent, link.getAttribute('href')])).toEqual([
      ['Placed', '/staff/orders?tab=PLACED'], ['Confirmed', '/staff/orders?tab=CONFIRMED'],
      ['Ready for delivery', '/staff/orders?tab=READY_FOR_DELIVERY'], ['Failed delivery', '/staff/orders?tab=FAILED_DELIVERY'],
      ['Review', '/staff/orders?tab=REVIEW'], ['Cash to record', '/staff/orders?tab=CASH_TO_RECORD'],
      ['Refunds to review', '/staff/orders?tab=REFUNDS'], ['Refunds to send', '/staff/orders?tab=REFUNDS_TO_SEND'],
      ['Failed messages', '/staff/orders?tab=MESSAGES'],
    ]);
    const out = tile('Out for delivery');
    expect(out.tagName).toBe('DIV');
    expect(out.className).toContain('kpi');
    expect(out.closest('a')).toBeNull();
    expect([...container.querySelectorAll('[href]')].filter((link) => (link.getAttribute('href') ?? '').startsWith('/admin'))).toEqual([]);
  });

  it('marks Review, Failed delivery and Failed messages as alerts only when they have a count, by kind and never by age', async () => {
    await mount();
    expect([...container.querySelectorAll('.kpi.is-alert .label')].map((label) => label.textContent))
      .toEqual(['Failed delivery', 'Review', 'Failed messages']);
    await act(async () => root!.unmount());
    root = undefined;
    document.body.replaceChildren();
    answer = () => respond(bodyNow((body) => {
      for (const entry of body.queues) { entry.count = entry.queue === 'PLACED' ? 3 : 0; entry.oldestSince = entry.queue === 'PLACED' ? '2026-01-01T00:00:00Z' : null;
        entry.aging = entry.queue === 'MESSAGES' ? null : entry.queue === 'PLACED' ? [0, 0, 3] : [0, 0, 0]; }
    }));
    await mount();
    expect(container.querySelectorAll('.kpi.is-alert'), 'a very old Placed queue is not an alert').toHaveLength(0);
  });

  it('shows the Waiting time table with a row for each aged queue that has a count, linked like the tiles', async () => {
    await mount();
    const table = waitingTable();
    expect(table.querySelector('caption')?.className).toContain('sr-only');
    expect([...table.querySelectorAll('thead th')].map((cell) => [cell.textContent, cell.getAttribute('scope')])).toEqual([
      ['Queue', 'col'], ['Under 1 day', 'col'], ['1 to 3 days', 'col'], ['3 days or more', 'col']]);
    const rows = [...waitingRows()];
    expect(rows.map(rowCells)).toEqual([
      ['Placed', '12', '0', '0'], ['Confirmed', '4', '2', '0'], ['Ready for delivery', '5', '3', '0'],
      ['Out for delivery', '4', '4', '1'], ['Failed delivery', '0', '1', '1'], ['Review', '5', '0', '0'],
      ['Cash to record', '1', '0', '2'], ['Refunds to send', '1', '0', '0']]);
    expect(rows.map((row) => row.querySelector('th')?.getAttribute('scope'))).toEqual(Array(8).fill('row'));
    expect(rows.map((row) => row.querySelector('th a')?.getAttribute('href') ?? null)).toEqual([
      '/staff/orders?tab=PLACED', '/staff/orders?tab=CONFIRMED', '/staff/orders?tab=READY_FOR_DELIVERY', null,
      '/staff/orders?tab=FAILED_DELIVERY', '/staff/orders?tab=REVIEW', '/staff/orders?tab=CASH_TO_RECORD', '/staff/orders?tab=REFUNDS_TO_SEND']);
    expect(text()).toContain('Orders count from when they were placed; refunds from when they were requested or approved.');
    expect(text()).not.toContain('Nothing is waiting.');
  });

  it.each([
    [[24, 72], ['Under 1 day', '1 to 3 days', '3 days or more']],
    [[12, 48], ['Under 12 hours', '12 hours to 2 days', '2 days or more']],
    [[1, 2], ['Under 1 hour', '1 to 2 hours', '2 hours or more']],
    [[24, 168], ['Under 1 day', '1 to 7 days', '7 days or more']],
  ])('labels the three Waiting time columns for the boundaries %j', async (boundaries, labels) => {
    answer = () => respond(bodyNow((body) => { body.agingBoundaryHours = boundaries; }));
    await mount();
    expect([...waitingTable().querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['Queue', ...labels]);
  });

  it('shows the Delivery load as a closed disclosure with the count in its summary and a plain-text table', async () => {
    await mount();
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toBe('Delivery load (2 people)');
    expect([...loadTable()!.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['Person', 'Ready', 'Out']);
    expect([...loadTable()!.querySelectorAll('tbody tr')].map(rowCells)).toEqual([['rider.karim', '2', '3'], ['rider.anika', '1', '2']]);
    expect(details.querySelector('a')).toBeNull();
    expect(text()).not.toContain('Showing the 50 busiest');
    expect(text()).not.toContain('No orders are assigned to delivery people.');
  });

  it.each([[1, 'Delivery load (1 person)'], [3, 'Delivery load (3 people)']])('writes the Delivery load summary for %i listed people', async (count, summary) => {
    answer = () => respond(bodyNow((body) => {
      body.deliveryLoad.people = Array.from({ length: count }, (_, index) => ({ username: `rider.${index}`, ready: 1, out: 0 }));
      body.deliveryLoad.totalPeople = count;
    }));
    await mount();
    expect(container.querySelector('details summary')?.textContent).toBe(summary);
  });

  it('shows the truncated-load line only when totalPeople is above the 50 listed', async () => {
    answer = () => Response.json(JSON.parse(JSON.stringify(contract.success.truncatedLoad)));
    await mount();
    expect(loadTable()!.querySelectorAll('tbody tr')).toHaveLength(50);
    expect(container.querySelector('details summary')?.textContent).toBe('Delivery load (61 people)');
    expect(container.querySelector('details')?.textContent).toContain('Showing the 50 busiest of 61.');
    await act(async () => root!.unmount());
    root = undefined;
    document.body.replaceChildren();
    answer = () => respond(bodyNow((body) => {
      body.deliveryLoad.people = Array.from({ length: 50 }, (_, index) => ({ username: `rider.${String(index).padStart(2, '0')}`, ready: 1, out: 0 }));
      body.deliveryLoad.totalPeople = 50;
    }));
    await mount();
    expect(container.querySelector('details')?.textContent, 'exactly 50 people is not truncated').not.toContain('Showing the 50 busiest');
  });

  it('renders a username as plain text, never as markup or a link', async () => {
    answer = () => respond(bodyNow((body) => {
      body.deliveryLoad.people = [{ username: '<b>rider</b>&amp;', ready: 1, out: 0 }];
      body.deliveryLoad.totalPeople = 1;
    }));
    await mount();
    const cell = container.querySelector('details tbody td, details tbody th') as HTMLElement;
    expect(cell.textContent).toBe('<b>rider</b>&amp;');
    expect(container.querySelector('details b')).toBeNull();
    expect(container.querySelector('details a')).toBeNull();
  });

  it('shows the empty store as zero tiles, no Oldest hint, and the two empty texts', async () => {
    answer = () => Response.json({ ...JSON.parse(JSON.stringify(contract.success.empty)), asOf: new Date().toISOString() });
    await mount();
    expect(values()).toEqual(Array(10).fill('0'));
    expect(container.querySelectorAll('.kpi .delta')).toHaveLength(0);
    expect(container.querySelectorAll('.kpi.is-alert')).toHaveLength(0);
    expect(text()).toContain('Nothing is waiting.');
    expect(waitingTable()).toBeUndefined();
    expect(container.querySelector('details summary')?.textContent).toBe('Delivery load (0 people)');
    expect(container.querySelector('details')?.textContent).toContain('No orders are assigned to delivery people.');
    expect(container.querySelector('details table')).toBeNull();
  });

  it('groups a large count', async () => {
    answer = () => respond(bodyNow((body) => { body.queues[0].count = 12_345; body.queues[0].aging = [12_345, 0, 0]; }));
    await mount();
    expect(value('Placed')).toBe('12,345');
  });

  it('has exactly one button outside the disclosure while ready, no Retry, no money row, no sidebar and no export', async () => {
    await mount();
    expect(buttons().map((candidate) => candidate.textContent)).toEqual(['Refresh']);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(text()).not.toMatch(/Net collections|Collected payments|Original order value|Download|Export/);
    expect(container.querySelector('nav, aside')).toBeNull();
  });

  it('renders the same page for an Admin and a Moderator, with no /admin link for either', async () => {
    await mount(restoredStaff);
    const admin = container.innerHTML;
    await act(async () => root!.unmount());
    root = undefined;
    document.body.replaceChildren();
    await mount(restoredModerator);
    expect(container.innerHTML).toBe(admin);
    expect(container.innerHTML).not.toContain('href="/admin');
  });

  it('shows the danger alert with Retry when the first load fails, focuses it, and recovers on Retry', async () => {
    answer = failure(503);
    await mount();
    const alert = container.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('Couldn\'t load the dashboard.');
    expect(document.activeElement).toBe(alert);
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(container.querySelector('.kpi')).toBeNull();
    expect(text()).not.toContain('Updated');
    answer = ok;
    await click(button('Retry'));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(value('Placed')).toBe('12');
    expect(button('Retry')).toBeUndefined();
  });

  it.each([
    ['a missing queue', (body: Body) => { body.queues.pop(); }],
    ['aging that does not sum', (body: Body) => { body.queues[0].aging = [1, 0, 0]; }],
    ['an extra key', (body: Body) => { Object.assign(body, { extra: 1 }); }],
  ])('treats a body with %s as a failure and shows no figures', async (_name, change) => {
    answer = () => respond(bodyNow(change));
    await mount();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Couldn\'t load the dashboard.');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
  });

  it('keeps the figures and the time, and shows a polite warning with Retry and a stale dot, when a refresh fails', async () => {
    await mount();
    const before = values();
    answer = failure(500);
    await click(button('Refresh'));
    const notice = warning()!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain('Showing data from 19 Dec 2026, 10:41 am.');
    expect(notice.textContent).toMatch(/Couldn.t refresh\./);
    expect(values()).toEqual(before);
    expect(freshness()?.textContent).toBe('Updated 19 Dec 2026, 10:41 am');
    expect(freshness()?.className).toContain('is-stale');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    answer = ok;
    await click(button('Retry'));
    expect(container.textContent).not.toMatch(/Couldn.t refresh/);
    expect(button('Retry')).toBeUndefined();
    expect(freshness()?.className).not.toContain('is-stale');
  });

  it('treats a network failure like a server failure and keeps the figures', async () => {
    await mount();
    answer = () => { throw new TypeError('Failed to fetch'); };
    await click(button('Refresh'));
    expect(warning()?.textContent).toMatch(/Couldn.t refresh\./);
    expect(value('Placed')).toBe('12');
  });

  it('a 401 clears the tiles and sends the visitor to sign-in', async () => {
    await mount();
    answer = () => { throw new ApiError('AUTHENTICATION_REQUIRED', 401); };
    await click(button('Refresh'));
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('a defensive 403 clears the tiles, shows the access-denied alert and stops polling', async () => {
    await mount();
    answer = () => { throw new ApiError('ACCESS_DENIED', 403); };
    await click(button('Refresh'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('You don’t have permission to do that.');
    expect(container.querySelectorAll('.kpi .value')).toHaveLength(0);
    expect(text()).not.toContain('Delivery load');
    const count = calls.length;
    await advance(3 * interval + 1000);
    expect(calls).toHaveLength(count);
  });

  it('sends no request for a Customer and redirects to /account', async () => {
    await mount(restoredCustomer);
    expect(calls).toHaveLength(0);
    expect(router.replace).toHaveBeenCalledWith('/account');
    expect(container.querySelectorAll('.kpi')).toHaveLength(0);
    expect(container.querySelector('h1')).toBeNull();
  });

  it('sends no request when signed out and redirects to sign-in', async () => {
    await mount(null);
    expect(calls).toHaveLength(0);
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });
});

describe('U-F2 Refresh, Retry and overlapping reads', () => {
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
    await act(async () => held.resolve(respond(bodyNow())));
    await flush();
    expect(refresh.disabled).toBe(false);
    expect(refresh.getAttribute('aria-busy')).not.toBe('true');
  });

  it('keeps focus on Refresh when it had focus as the load began', async () => {
    await mount();
    const held = deferred<Response>();
    answer = () => held.promise;
    await click(button('Refresh'));
    await act(async () => held.resolve(respond(bodyNow())));
    await flush();
    expect(document.activeElement).toBe(button('Refresh'));
  });

  it('keeps Retry enabled during a load, then gives focus to Refresh when the read ends', async () => {
    await mount();
    // As in a browser, a disabled button cannot take focus; jsdom would let it.
    const refresh = button('Refresh');
    const focus = refresh.focus.bind(refresh);
    vi.spyOn(refresh, 'focus').mockImplementation(() => { if (!refresh.disabled) focus(); });
    answer = failure(500);
    await click(button('Refresh'));
    await act(async () => refresh.blur());
    const held = deferred<Response>();
    answer = () => held.promise;
    const retry = button('Retry');
    await click(retry);
    expect(refresh.disabled, 'Refresh is disabled during the load').toBe(true);
    expect(button('Retry').disabled, 'Retry stays enabled').toBe(false);
    expect(document.activeElement).toBe(retry);
    await act(async () => held.resolve(respond(bodyNow())));
    await flush();
    expect(document.activeElement).toBe(refresh);
  });

  it('applies only the latest started load: an older answer arriving later never replaces newer figures, whether it succeeds or fails', async () => {
    await mount();
    // Overlap through Retry, which stays enabled: a failed refresh, then a Retry read, then the scheduled read.
    answer = failure(500);
    await click(button('Refresh'));
    const older = deferred<Response>();
    const newer = deferred<Response>();
    answer = (call) => (call === 3 ? older.promise : newer.promise);
    await click(button('Retry'));
    await click(button('Retry'));
    expect(calls).toHaveLength(4);
    await act(async () => newer.resolve(respond(bodyNow((body) => { body.queues[0].count = 7; body.queues[0].aging = [7, 0, 0]; }))));
    await flush();
    expect(value('Placed')).toBe('7');
    await act(async () => older.resolve(respond(bodyNow((body) => { body.queues[0].count = 1; body.queues[0].aging = [1, 0, 0]; }))));
    await flush();
    expect(value('Placed'), 'the superseded answer was delivered and ignored').toBe('7');

    answer = failure(500);
    await click(button('Refresh'));
    const olderFailure = deferred<Response>();
    answer = (call) => (call === 6 ? olderFailure.promise : respond(bodyNow((body) => { body.queues[0].count = 8; body.queues[0].aging = [8, 0, 0]; })));
    await click(button('Retry'));
    await click(button('Retry'));
    await act(async () => olderFailure.resolve(Response.json({ code: 'INTERNAL_ERROR', message: 'x', requestId: 'r' }, { status: 500 })));
    await flush();
    expect(value('Placed')).toBe('8');
    expect(container.textContent).not.toMatch(/Couldn.t refresh/);
  });
});

describe('U-F2 schedule and visibility', () => {
  it('reads again every 30 s while visible, and not at 29.9 s, from the start of the previous attempt', async () => {
    await mount();
    expect(calls).toHaveLength(1);
    await advance(29_900);
    expect(calls).toHaveLength(1);
    await advance(100);
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBe(interval);
    await advance(interval);
    expect(calls).toHaveLength(3);
    expect(calls[2].at - calls[1].at).toBe(interval);
    expect(calls.map((call) => call.path)).toEqual(Array(3).fill('/api/staff/work-queues'));
  });

  it('counts the 30 s from the start of a slow attempt, not from its end', async () => {
    await mount();
    const held = deferred<Response>();
    answer = () => held.promise;
    await advance(interval);
    expect(calls).toHaveLength(2);
    await advance(5_000);
    await act(async () => held.resolve(respond(bodyNow())));
    await flush();
    answer = ok;
    await advance(interval - 5_000);
    expect(calls).toHaveLength(3);
    expect(calls[2].at - calls[1].at).toBe(interval);
  });

  it('a manual Refresh restarts the schedule', async () => {
    await mount();
    await advance(20_000);
    await click(button('Refresh'));
    expect(calls).toHaveLength(2);
    await advance(interval - 1000);
    expect(calls).toHaveLength(2);
    await advance(1000);
    expect(calls).toHaveLength(3);
  });

  it('sends nothing while hidden, even after 10 minutes', async () => {
    await mount();
    await changeVisibility('hidden');
    await advance(10 * 60_000);
    expect(calls).toHaveLength(1);
  });

  it('on becoming visible when due, reads once at once and marks the figures stale until it succeeds', async () => {
    await mount();
    await changeVisibility('hidden');
    await advance(10 * 60_000);
    const held = deferred<Response>();
    answer = () => held.promise;
    await changeVisibility('visible');
    await flush();
    expect(calls).toHaveLength(2);
    expect(freshness()?.className, 'stale while the read runs').toContain('is-stale');
    await act(async () => held.resolve(respond(bodyNow())));
    await flush();
    expect(freshness()?.className).not.toContain('is-stale');
    expect(freshness()?.textContent).toBe('Updated 19 Dec 2026, 10:51 am');
    answer = ok;
    await advance(interval - 1000);
    expect(calls).toHaveLength(2);
    await advance(1000);
    expect(calls).toHaveLength(3);
  });

  it('on becoming visible when not due, reads at the remainder and never shows the dot stale', async () => {
    await mount();
    await advance(10_000);
    await changeVisibility('hidden');
    await advance(10_000);
    await changeVisibility('visible');
    await flush();
    expect(calls).toHaveLength(1);
    expect(freshness()?.className).not.toContain('is-stale');
    await advance(interval - 20_000 - 1000);
    expect(calls).toHaveLength(1);
    await advance(1000);
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBe(interval);
  });

  it('waits to make the first read while the tab is hidden, and reads when it is shown', async () => {
    setVisibility('hidden');
    await mount();
    expect(calls).toHaveLength(0);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Loading dashboard…');
    await advance(10 * 60_000);
    expect(calls).toHaveLength(0);
    await changeVisibility('visible');
    await flush();
    expect(calls).toHaveLength(1);
    expect(value('Placed')).toBe('12');
  });

  it('lets a read in flight finish while hidden and applies its answer', async () => {
    await mount();
    const held = deferred<Response>();
    answer = () => held.promise;
    await advance(interval);
    await changeVisibility('hidden');
    await act(async () => held.resolve(respond(bodyNow((body) => { body.queues[0].count = 5; body.queues[0].aging = [5, 0, 0]; }))));
    await flush();
    expect(value('Placed')).toBe('5');
    expect(calls).toHaveLength(2);
  });

  it('after a failed refresh the next scheduled attempt still runs, and its success clears the alert', async () => {
    await mount();
    answer = failure(503);
    await advance(interval);
    expect(container.textContent).toMatch(/Couldn.t refresh\. Showing data from 19 Dec 2026, 10:41 am\./);
    expect(freshness()?.textContent).toBe('Updated 19 Dec 2026, 10:41 am');
    answer = () => respond(bodyNow((body) => { body.queues[0].count = 4; body.queues[0].aging = [4, 0, 0]; }));
    await advance(interval);
    expect(calls).toHaveLength(3);
    expect(container.textContent).not.toMatch(/Couldn.t refresh/);
    expect(value('Placed')).toBe('4');
    expect(freshness()?.textContent).toBe('Updated 19 Dec 2026, 10:42 am');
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

describe('U-F2 routine reads do not disturb the reader', () => {
  it('a successful 30 s read keeps keyboard focus on a tile link and keeps the same element', async () => {
    await mount();
    const link = tile('Review') as HTMLAnchorElement;
    link.focus();
    expect(document.activeElement).toBe(link);
    answer = () => respond(bodyNow((body) => { body.queues[5].count = 6; body.queues[5].aging = [6, 0, 0]; }));
    await advance(interval);
    expect(calls).toHaveLength(2);
    expect(value('Review')).toBe('6');
    expect(tile('Review'), 'the focused link was not remounted').toBe(link);
    expect(document.activeElement).toBe(link);
  });

  it('a successful read keeps focus on the Delivery load summary and keeps the disclosure open', async () => {
    await mount();
    const details = container.querySelector('details') as HTMLDetailsElement;
    const summary = details.querySelector('summary') as HTMLElement;
    await act(async () => { details.open = true; });
    summary.focus();
    await advance(interval);
    expect(calls).toHaveLength(2);
    expect(container.querySelector('details')).toBe(details);
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(summary);
  });

  it('a successful read changes no live-region text and puts the time in no live region', async () => {
    await mount();
    const live = () => [...container.querySelectorAll('[role="status"], [role="alert"], [aria-live]')].map((node) => node.textContent);
    expect(live()).toEqual([]);
    const mutations: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if ((record.target as Element).closest?.('[role="status"], [role="alert"], [aria-live]')) mutations.push(record.type);
      }
    });
    observer.observe(container, { subtree: true, childList: true, characterData: true, attributes: true });
    await advance(interval);
    await advance(interval);
    observer.disconnect();
    expect(calls).toHaveLength(3);
    expect(mutations).toEqual([]);
    expect(live()).toEqual([]);
    expect(freshness()?.getAttribute('role')).toBeNull();
    expect(freshness()?.getAttribute('aria-live')).toBeNull();
    expect(freshness()?.closest('[role], [aria-live]')).toBeNull();
    expect(freshness()?.textContent).toBe('Updated 19 Dec 2026, 10:42 am');
  });
});
