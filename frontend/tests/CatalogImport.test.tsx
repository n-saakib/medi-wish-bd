// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogImport } from '../src/catalog/CatalogImport';
import { ApiError } from '../src/lib/api';
import type { ImportReport } from '../src/lib/catalogImport';
import type { SessionClient } from '../src/lib/session';
import messages from '../messages/en.json';
import { deferred, restoredStaff } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/staff/products/import' }));

const clean: ImportReport = {
  applied: false, rows: 3, created: 2, updated: 1, unchanged: 0, priceCellsIgnored: 0, derivedCellsIgnored: 0, problemRows: 0,
  problems: [],
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;
type Call = { path: string; init: RequestInit };

/** A staff session whose requests answer with `answer`; every request is recorded in `calls`. */
function source(answer: Answer) {
  const calls: Call[] = [];
  const authenticatedFetch: SessionClient['authenticatedFetch'] = async (path, init, read) => {
    calls.push({ path, init });
    return read(await answer(path, init));
  };
  return { calls, session: createSessionSource({ restoreSession: async () => restoredStaff, authenticatedFetch }) };
}
const previews = (calls: Call[]) => calls.filter((call) => call.path.endsWith('/preview'));
const applies = (calls: Call[]) => calls.filter((call) => call.path === '/api/staff/catalog-imports');
const sentId = (call: Call) => (call.init.body as FormData).get('id');

function button(view: ParentNode, text: string | RegExp) {
  const found = [...view.querySelectorAll<HTMLButtonElement>('button')]
    .find((item) => (typeof text === 'string' ? item.textContent === text : text.test(item.textContent ?? '')));
  if (!found) throw Error(`Missing button ${text}`);
  return found;
}
const importButton = (view: ParentNode) => button(view, /^Import \d+ rows?$/);
const hasButton = (view: ParentNode, text: string | RegExp) => {
  try { button(view, text); return true; } catch { return false; }
};
async function click(target: HTMLElement) { await act(async () => target.click()); await settle(); }
async function choose(view: ParentNode, file: File) {
  const input = requiredElement<HTMLInputElement>(view, 'input[type="file"]');
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  await settle();
}
const csvFile = (name = 'a.csv') => new File(['id,version'], name, { type: 'text/csv' });
const tile = (view: ParentNode, label: string) => [...view.querySelectorAll('.kpi')]
  .find((item) => item.querySelector('.label')?.textContent === label);
const alertElement = (view: ParentNode) => view.querySelector<HTMLElement>('[role="alert"]');

beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

describe('Catalog import page', () => {
  it('shows the empty state with the template link and a hidden file input', async () => {
    const { calls, session } = source(() => Response.json(clean));
    const view = await renderWithSession(createElement(CatalogImport), session);
    expect(view.querySelectorAll('main')).toHaveLength(1);
    expect([...view.querySelectorAll('h1')].map((item) => item.textContent)).toEqual(['Import products']);
    expect(view.textContent).toContain(messages.catalogImport.lead);
    const template = requiredElement<HTMLAnchorElement>(view, 'a[download]');
    expect(template.getAttribute('href')).toBe('/catalog-import-template.csv');
    expect(template.textContent).toBe('Download template');
    const input = requiredElement<HTMLInputElement>(view, 'input[type="file"]');
    expect(input.accept).toBe('.csv,.xlsx');
    expect(input.hidden).toBe(true);
    const chooser = button(view, /Choose a \.csv or \.xlsx file/);
    expect(chooser.textContent).toContain('max 3 MB · up to 1,000 rows');
    expect(chooser.querySelector('svg')).not.toBeNull();
    expect(hasButton(view, 'Remove')).toBe(false);
    expect(hasButton(view, /^Import \d+ rows?$/)).toBe(false);
    expect(view.textContent).not.toMatch(/export|recent imports/i);
    expect(calls).toEqual([]);
  });

  it('renders nothing interactive and redirects without a staff session', async () => {
    const view = await renderWithSession(createElement(CatalogImport));
    expect(view.querySelector('input[type="file"]')).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it.each([
    ['a.pdf', 1, 'Only .csv and .xlsx files can be imported.'],
    ['a.xlsm', 1, 'Only .csv and .xlsx files can be imported.'],
    ['a.csv', 0, 'This file is empty.'],
    ['a.csv', 3_145_729, 'This file is larger than 3 MB.'],
  ])('stops %s of %s bytes before any request', async (name, size, message) => {
    const { calls, session } = source(() => Response.json(clean));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, new File([new Uint8Array(size)], name));
    expect(alertElement(view)?.textContent).toBe(message);
    expect(document.activeElement).toBe(alertElement(view));
    expect(view.querySelector('.kpi')).toBeNull();
    expect(calls).toEqual([]);
    expect(requiredElement<HTMLInputElement>(view, 'input[type="file"]').value).toBe('');
  });

  it('moves focus to each new refusal, even when one replaces another', async () => {
    const { session } = source(() => Response.json(clean));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, new File(['x'], 'a.pdf'));
    const chooser = button(view, /Choose a/);
    await act(async () => chooser.focus());
    await choose(view, new File([], 'b.csv'));
    expect(alertElement(view)?.textContent).toBe('This file is empty.');
    expect(document.activeElement).toBe(alertElement(view));
  });

  it('shows "Checking the file…" while the preview runs, then the file, tiles and Import button', async () => {
    const held = deferred<Response>();
    const { calls, session } = source(() => held.promise);
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile('catalog.csv'));
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Checking the file…');
    expect(view.textContent).toContain('catalog.csv');
    expect(view.querySelector('.kpi')).toBeNull();
    await act(async () => held.resolve(Response.json(clean))); await settle();
    expect(view.querySelector('[role="status"]')).toBeNull();
    expect(tile(view, 'New')?.querySelector('.value')?.textContent).toBe('2');
    expect(tile(view, 'Updated')?.querySelector('.value')?.textContent).toBe('1');
    const problems = tile(view, 'Rows with problems');
    expect(problems?.querySelector('.value')?.textContent).toBe('0');
    expect(problems?.classList.contains('is-alert')).toBe(false);
    expect(importButton(view).textContent).toBe('Import 3 rows');
    expect(importButton(view).disabled).toBe(false);
    expect(view.querySelector('table')).toBeNull();
    expect(previews(calls)).toHaveLength(1);
    expect((previews(calls)[0].init.body as FormData).get('file')).toBeInstanceOf(File);
  });

  it('imports, clears the file and focuses the success message', async () => {
    const { calls, session } = source((path) => Response.json(path.endsWith('/preview') ? clean
      : { ...clean, applied: true }));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile('catalog.csv'));
    await click(importButton(view));
    const result = requiredElement<HTMLElement>(view, '.alert-success');
    expect(result.getAttribute('role')).toBe('status');
    expect(result.textContent).toBe('Import complete: 2 new, 1 updated.');
    expect(document.activeElement).toBe(result);
    expect(view.textContent).not.toContain('catalog.csv');
    expect(view.querySelector('.kpi')).toBeNull();
    expect(hasButton(view, /Choose a/)).toBe(true);
    expect(applies(calls)).toHaveLength(1);
    expect(sentId(applies(calls)[0])).toMatch(uuid);
  });

  it('keeps the derived cell note with the import result (U-F2)', async () => {
    const edited = { ...clean, derivedCellsIgnored: 2 };
    const { session } = source((path) => Response.json(path.endsWith('/preview') ? edited
      : { ...edited, applied: true }));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    await click(importButton(view));
    expect(requiredElement<HTMLElement>(view, '.alert-success').textContent).toBe('Import complete: 2 new, 1 updated.');
    expect(document.activeElement).toBe(requiredElement<HTMLElement>(view, '.alert-success'));
    const note = [...view.querySelectorAll('p.small.muted')]
      .filter((item) => item.textContent?.startsWith('Derived price columns'));
    expect(note.map((item) => item.textContent)).toEqual([
      "Derived price columns are for reference only. 2 rows have derived values that differ from today's prices; they were not imported."]);
    await choose(view, csvFile());
    expect(view.querySelector('.alert-success')).toBeNull();
  });

  it.each([
    [1, 1, 'Import 1 row', '1 row has no changes.'],
    [2, 2, 'Import 4 rows', '2 rows have no changes.'],
  ])('uses plural-correct copy for %s new and %s unchanged rows', async (created, unchanged, label, line) => {
    const { session } = source(() => Response.json({ ...clean, created, updated: created === 1 ? 0 : 2, unchanged,
      rows: created + (created === 1 ? 0 : 2) + unchanged }));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    expect(importButton(view).textContent).toBe(label);
    expect(view.textContent).toContain(line);
  });

  it('disables Import for a file that changes nothing', async () => {
    const { session } = source(() => Response.json({ ...clean, created: 0, updated: 0, unchanged: 3 }));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    expect(importButton(view).textContent).toBe('Import 0 rows');
    expect(importButton(view).disabled).toBe(true);
    expect(view.textContent).toContain('This file changes nothing.');
    expect(view.textContent).toContain('3 rows have no changes.');
  });

  it.each([
    [1, 'Price columns are ignored for Moderators. 1 row has a price or MRP that was not applied.'],
    [2, 'Price columns are ignored for Moderators. 2 rows have a price or MRP that was not applied.'],
    [0, null],
  ] as const)('shows the price notice when the server ignored %s price cells', async (ignored, text) => {
    const { calls, session } = source(() => Response.json({ ...clean, priceCellsIgnored: ignored }));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    expect(calls.map((call) => call.path)).toEqual(['/api/staff/catalog-imports/preview']);
    const notice = view.querySelector('.alert-warn');
    if (text === null) { expect(notice).toBeNull(); return; }
    expect(notice?.textContent).toBe(text);
    expect(notice?.querySelector('svg rect')).not.toBeNull();
    expect(notice?.getAttribute('role')).toBeNull();
  });

  it.each([
    [1, "Derived price columns are for reference only. 1 row has derived values that differ from today's prices; they were not imported."],
    [3, "Derived price columns are for reference only. 3 rows have derived values that differ from today's prices; they were not imported."],
    [0, null],
  ] as const)('notes %s rows with edited derived cells as plain text (U-F2)', async (derived, text) => {
    const { session } = source(() => Response.json({ ...clean, derivedCellsIgnored: derived, priceCellsIgnored: 1 }));
    const view = await renderWithSession(createElement(CatalogImport), session);
    const before = document.activeElement;
    await choose(view, csvFile());
    const note = [...view.querySelectorAll('p.small.muted')]
      .find((item) => item.textContent?.startsWith('Derived price columns'));
    expect(view.querySelector('.alert-warn')?.textContent).toBe(
      'Price columns are ignored for Moderators. 1 row has a price or MRP that was not applied.');
    if (text === null) { expect(note).toBeUndefined(); return; }
    expect(note?.textContent).toBe(text);
    expect(note?.getAttribute('role')).toBeNull();
    expect(note?.closest('.alert')).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it('lists problems and blocks Import', async () => {
    const report = { ...clean, rows: 3, created: 1, updated: 0, problemRows: 2, problems: [
      { row: 3, column: 'saleUnit', code: 'REQUIRED', product: 'No unit' },
      { row: 3, column: 'mrp', code: 'PRICE_ABOVE_MRP', product: 'No unit' },
      { row: 4, column: null, code: 'STALE', product: null },
    ] };
    const { session } = source(() => Response.json(report));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    expect(tile(view, 'Rows with problems')?.classList.contains('is-alert')).toBe(true);
    const table = requiredElement<HTMLTableElement>(view, 'table');
    expect([...table.querySelectorAll('th')].map((cell) => cell.textContent)).toEqual(['Row', 'Product', 'Problem']);
    expect([...table.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent)))
      .toEqual([
        ['3', 'No unit', 'saleUnit: A value is required.'],
        ['3', 'No unit', 'mrp: The selling price is above the MRP.'],
        ['4', '—', messages.catalogImport.problems.STALE],
      ]);
    expect(importButton(view).textContent).toBe('Import 1 row');
    expect(importButton(view).disabled).toBe(true);
    expect(view.textContent).toContain('Fix the file and choose it again. Nothing is imported until every row is valid.');
    expect(view.textContent).not.toContain('Showing the first');
  });

  it('has a reason for every problem code', () => {
    for (const code of ['REQUIRED', 'INVALID', 'FORMULA', 'UNKNOWN_PRODUCT', 'DUPLICATE_ID', 'KIND_MISMATCH',
      'UNKNOWN_CATEGORY', 'STALE', 'PRICE_REQUIRED', 'PRICE_ABOVE_MRP', 'MRP_NEEDS_PRICE']) {
      expect(messages.catalogImport.problems[code as keyof typeof messages.catalogImport.problems], code).toMatch(/\S/);
    }
  });

  it.each([
    [1, 100, 'Showing the first 100 of 150 rows with problems.'],
    [2, 50, 'Showing the first 50 of 150 rows with problems.'],
  ])('says how many rows are shown when %s problems per row are cut at 100', async (perRow, shown, text) => {
    const problems = Array.from({ length: 100 }, (_, index) => ({
      row: Math.floor(index / perRow) + 2, column: index % perRow === 0 ? 'name' : 'saleUnit', code: 'REQUIRED', product: null }));
    const { session } = source(() => Response.json({ ...clean, rows: 150, created: 0, updated: 0, problemRows: 150, problems }));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    expect(view.querySelectorAll('tbody tr')).toHaveLength(100);
    expect(new Set([...view.querySelectorAll('tbody tr td:first-child')].map((cell) => cell.textContent)).size).toBe(shown);
    expect(view.textContent).toContain(text);
  });

  it('shows a changed report returned by Import instead of a success', async () => {
    const stale = { ...clean, rows: 3, created: 2, updated: 0, problemRows: 1, problems: [{ row: 2, column: null, code: 'STALE', product: 'P1' }] };
    const { session } = source((path) => Response.json(path.endsWith('/preview') ? clean : stale));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    await click(importButton(view));
    expect(view.querySelector('.alert-success')).toBeNull();
    expect(view.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(importButton(view).disabled).toBe(true);
  });

  it('sends one apply for a double click', async () => {
    const held = deferred<Response>();
    const { calls, session } = source((path) => (path.endsWith('/preview') ? Response.json(clean) : held.promise));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    const target = importButton(view);
    await act(async () => { target.click(); target.click(); });
    expect(applies(calls)).toHaveLength(1);
    expect(importButton(view).disabled).toBe(true);
    expect(button(view, 'Remove').disabled).toBe(true);
    await act(async () => held.resolve(Response.json({ ...clean, applied: true }))); await settle();
    expect(applies(calls)).toHaveLength(1);
    expect(view.querySelector('.alert-success')).not.toBeNull();
  });

  it.each([0, 503])('retries an apply that failed with status %s using the same import id', async (status) => {
    let attempts = 0;
    const { calls, session } = source((path) => {
      if (path.endsWith('/preview')) return Response.json(clean);
      attempts += 1;
      if (attempts === 1) {
        if (status === 0) throw new ApiError('REQUEST_FAILED', 0);
        return Response.json({ code: 'SERVICE_UNAVAILABLE' }, { status });
      }
      return Response.json({ ...clean, applied: true });
    });
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    await click(importButton(view));
    const alert = alertElement(view)!;
    expect(alert.textContent).toContain(messages.errors.genericError);
    expect(document.activeElement).toBe(alert);
    expect(view.textContent).toContain('a.csv');
    await click(button(view, 'Try again'));
    expect(applies(calls)).toHaveLength(2);
    expect(sentId(applies(calls)[1])).toBe(sentId(applies(calls)[0]));
    expect(document.activeElement).toBe(requiredElement(view, '.alert-success'));
  });

  it('retries a preview lost with status 0 and keeps the import id for that file', async () => {
    let previewsSent = 0;
    const { calls, session } = source((path) => {
      if (path.endsWith('/preview') && ++previewsSent === 1) throw new ApiError('REQUEST_FAILED', 0);
      return Response.json(path.endsWith('/preview') ? clean : { ...clean, applied: true });
    });
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    expect(view.querySelector('.kpi')).toBeNull();
    await click(button(view, 'Try again'));
    expect(previews(calls)).toHaveLength(2);
    expect(tile(view, 'New')).toBeDefined();
    await click(importButton(view));
    expect(applies(calls)).toHaveLength(1);
  });

  it('sends a new import id after another file is chosen', async () => {
    const { calls, session } = source((path) => Response.json(path.endsWith('/preview') ? clean
      : { ...clean, applied: true }));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile('one.csv'));
    await click(importButton(view));
    await choose(view, csvFile('one.csv'));
    await click(importButton(view));
    expect(applies(calls)).toHaveLength(2);
    expect(sentId(applies(calls)[1])).not.toBe(sentId(applies(calls)[0]));
  });

  it.each([
    ['IMPORT_FILE_INVALID', 400, 'preview'],
    ['IMPORT_COLUMNS_INVALID', 400, 'preview'],
    ['IMPORT_TOO_MANY_ROWS', 400, 'preview'],
    ['ACCESS_DENIED', 403, 'preview'],
    ['IMPORT_ALREADY_APPLIED', 409, 'apply'],
    ['ID_CONFLICT', 409, 'apply'],
  ])('shows %s from %s', async (code, status, route) => {
    const { session } = source((path) => (path.endsWith('/preview') === (route === 'preview')
      ? Response.json({ code }, { status }) : Response.json(clean)));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile());
    if (route === 'apply') await click(importButton(view));
    const alert = alertElement(view)!;
    const key = { IMPORT_FILE_INVALID: 'importFileInvalid', IMPORT_COLUMNS_INVALID: 'importColumnsInvalid',
      IMPORT_TOO_MANY_ROWS: 'importTooManyRows', ACCESS_DENIED: 'accessDenied', IMPORT_ALREADY_APPLIED: 'importAlreadyApplied',
      ID_CONFLICT: 'genericError' }[code] as keyof typeof messages.errors;
    expect(alert.textContent).toBe(messages.errors[key]);
    expect(document.activeElement).toBe(alert);
    expect(hasButton(view, 'Try again')).toBe(false);
    if (route === 'preview') {
      expect(view.querySelector('.kpi')).toBeNull();
      expect(hasButton(view, /Choose a/)).toBe(true);
    } else {
      expect(view.querySelector('.alert-success')).toBeNull();
      expect(hasButton(view, 'Remove')).toBe(true);
    }
  });

  it('ignores a late preview after Remove and returns focus to the file button', async () => {
    const held = deferred<Response>();
    const { session } = source(() => held.promise);
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile('late.csv'));
    await click(button(view, 'Remove'));
    expect(document.activeElement).toBe(button(view, /Choose a/));
    await act(async () => held.resolve(Response.json(clean))); await settle();
    expect(view.querySelector('.kpi')).toBeNull();
    expect(view.textContent).not.toContain('late.csv');
    expect(view.querySelector('[role="status"]')).toBeNull();
  });

  it('ignores a late preview for a replaced file', async () => {
    const first = deferred<Response>();
    let sent = 0;
    const { session } = source(() => (++sent === 1 ? first.promise : Response.json({ ...clean, rows: 6, created: 5 })));
    const view = await renderWithSession(createElement(CatalogImport), session);
    await choose(view, csvFile('first.csv'));
    await click(button(view, 'Remove'));
    await choose(view, csvFile('second.csv'));
    await act(async () => first.resolve(Response.json({ ...clean, rows: 10, created: 9 }))); await settle();
    expect(tile(view, 'New')?.querySelector('.value')?.textContent).toBe('5');
    expect(view.textContent).toContain('second.csv');
  });
});
