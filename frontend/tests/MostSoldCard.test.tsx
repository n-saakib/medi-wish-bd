// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MostSoldCard } from '../src/reports/MostSoldCard';
import { deferred, restoredStaff } from './fakeApi';
import contract from './fixtures/mostSoldContract.json';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

// Ticket 49 E2E-49-04 (U-F4): the staff Most Sold card on its own, with a fake authenticated session. Its place on the
// Reports page (read once, not part of the 240 s refresh, totals unaffected) is in ReportsView.test.tsx.

afterEach(unmountAll);

type Answer = () => Response | Promise<Response>;
const body = contract.staff.calculated;
const failure = (status: number, code: string) => () => Response.json({ code, message: 'x', requestId: 'r' }, { status });

async function mount(answer: Answer) {
  const paths: string[] = [];
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (path, _init, read) => {
      paths.push(path);
      return read(await answer());
    },
  });
  const view = await renderWithSession(createElement(MostSoldCard), source);
  return { view, paths };
}
const spoken = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('E2E-49-04 MostSoldCard', () => {
  it('shows a loading line while the one read is open, then the labelled table with the freshness line', async () => {
    const held = deferred<Response>();
    const { view, paths } = await mount(() => held.promise);
    expect(spoken(view)).toContain('Loading Most Sold…');
    expect(view.querySelector('table')).toBeNull();
    await act(async () => held.resolve(Response.json(body)));
    await settle();
    expect(paths).toEqual(['/api/staff/most-sold']);
    const region = requiredElement(view, 'section[aria-labelledby="most-sold-title"]');
    expect(requiredElement(region, '#most-sold-title').textContent).toBe('Most Sold');
    expect(spoken(region)).toContain('rolling 30 days · nightly · delivered, paid, kept');
    expect(spoken(region)).toContain('Calculated 20 Dec 2026, 3:00 am · orders placed 20 Nov 2026 – 19 Dec 2026 · Asia/Dhaka');
    expect(spoken(region)).not.toContain('Loading Most Sold');
    expect(Array.from(region.querySelectorAll('thead th'), (cell) => cell.getAttribute('scope'))).toEqual(['col', 'col', 'col', 'col']);
  });

  it('lists the rows in API order with grouped units, keeping a tie in the order given', async () => {
    const { view } = await mount(() => Response.json(body));
    const rows = Array.from(view.querySelectorAll('tbody tr'), (row) => Array.from(row.children, spoken));
    expect(rows).toEqual([['1', 'Paracetin 500', 'Strip of 10', '1,242'], ['2', 'Salbutamol Syrup', 'Bottle 100 ml', '42'],
      ['3', 'Oral Saline', 'Pack of 20', '42']]);
  });

  it('shows the never-calculated line, without a table or a freshness line', async () => {
    const { view } = await mount(() => Response.json(contract.staff.neverCalculated));
    expect(spoken(view)).toContain('Not calculated yet. Most Sold is calculated nightly.');
    expect(view.querySelector('table')).toBeNull();
    expect(spoken(view)).not.toContain('orders placed');
  });

  it('shows the empty line with the freshness line and no table', async () => {
    const { view } = await mount(() => Response.json(contract.staff.empty));
    expect(spoken(view)).toContain('No paid, delivered sales in this period.');
    expect(spoken(view)).toContain('orders placed 20 Nov 2026 – 19 Dec 2026');
    expect(view.querySelector('table')).toBeNull();
  });

  it('shows a failure as an in-card danger alert that takes no focus, with Retry, and recovers on Retry', async () => {
    let answer: Answer = failure(500, 'INTERNAL_ERROR');
    const { view, paths } = await mount(() => answer());
    const alert = requiredElement<HTMLElement>(view, '[role="alert"]');
    expect(spoken(alert)).toContain("Couldn't load Most Sold.");
    // an element with no tabindex attribute reports tabIndex -1 in jsdom, so the attribute itself is the proof
    expect(alert.hasAttribute('tabindex')).toBe(false);
    expect(document.activeElement).not.toBe(alert);
    expect(view.querySelector('table')).toBeNull();
    // Retry shows the loading status at once and a second failure brings the alert back
    const held = deferred<Response>();
    answer = () => held.promise;
    const retry = requiredElement<HTMLButtonElement>(view, 'button');
    retry.focus();
    await act(async () => retry.click());
    // the pressed button stays mounted, focused and disabled (aria-busy) while its read is open, so focus is not dropped
    expect(requiredElement<HTMLButtonElement>(view, 'button')).toBe(retry);
    expect(document.activeElement).toBe(retry);
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(spoken(requiredElement(view, '[role="status"]'))).toBe('Loading Most Sold…');
    expect(paths).toHaveLength(2);
    await act(async () => held.resolve(failure(500, 'INTERNAL_ERROR')()));
    await settle();
    expect(spoken(requiredElement(view, '[role="alert"]'))).toContain("Couldn't load Most Sold.");
    expect(requiredElement<HTMLButtonElement>(view, 'button')).toBe(retry);
    expect(retry.disabled).toBe(false);
    expect(retry.hasAttribute('aria-busy')).toBe(false);
    answer = () => Response.json(body);
    await act(async () => requiredElement<HTMLButtonElement>(view, 'button').click());
    await settle();
    expect(paths).toHaveLength(3);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(view.querySelectorAll('tbody tr')).toHaveLength(3);
  });

  it('shows the externalized access-denied message for a 403 and never the code', async () => {
    const { view } = await mount(failure(403, 'ACCESS_DENIED'));
    expect(spoken(requiredElement(view, '[role="alert"]'))).toContain('You don’t have permission to do that.');
    expect(spoken(view)).not.toContain('ACCESS_DENIED');
  });

  it('ignores an answer that arrives after the card was removed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const held = deferred<Response>();
    const { view } = await mount(() => held.promise);
    expect(spoken(view)).toContain('Loading Most Sold…');
    await unmountAll();
    await act(async () => held.resolve(Response.json(body)));
    await settle();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('shows no figure, link or control the plan excludes: no units on the public side, no export, no link', async () => {
    const { view } = await mount(() => Response.json(body));
    expect(view.querySelectorAll('a, button, input')).toHaveLength(0);
    expect(spoken(view).toLowerCase()).not.toMatch(/download|csv|export|revenue|profit|customer/);
  });
});
