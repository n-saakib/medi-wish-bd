// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import type { PublicCard } from '../src/lib/publicCards';
import type { SearchPage, SearchRequest } from '../src/lib/productSearch';
import { SearchResults } from '../src/storefront/SearchResults';
import { readSearch, resetSearchForTests, writeSearch } from '../src/storefront/searchState';
import { deferred } from './fakeApi';
import { renderWithSession, requiredElement, unmountAll } from './renderWithSession';

const api = vi.hoisted(() => ({ searchProducts: vi.fn() }));
vi.mock('../src/lib/productSearch', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/lib/productSearch')>(),
  searchProducts: api.searchProducts,
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));
vi.mock('next/image', () => ({ default: ({ preload, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { preload?: boolean }) =>
  createElement('img', { ...props, 'data-preload': preload ? 'true' : undefined }) }));

const categories = [
  { id: '5f0e1b7a-9a7d-4f0f-8c33-2a7f6c9d2b02', name: 'Fever & pain' },
  { id: '0b9c2f2e-4a51-4d1e-9a65-3f1e2d7c1a01', name: 'Antibiotics' },
];
const cardAt = (index: number): PublicCard => ({
  id: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e${String(index).padStart(2, '0')}`,
  name: `Napa ${index}`, genericName: 'Paracetamol', saleUnit: 'Strip of 10 tablets', image: null,
  price: { sellingPrice: '120.00', mrp: null, price: '95.00', saving: '25.00', discount: null },
});
const pageOf = (count: number, totalItems = count, page = 0): SearchPage =>
  ({ items: Array.from({ length: count }, (_, index) => cardAt(index + 1)), page, size: 24, totalItems });

let view: HTMLElement;
const heading = () => requiredElement(view, 'h1').textContent;
const results = () => view.querySelector<HTMLElement>('#search-results');
const names = () => Array.from(view.querySelectorAll('article .name')).map((link) => link.textContent);
const button = (text: string) => Array.from(view.querySelectorAll('button')).find((element) => element.textContent === text);
const lastRequest = (): SearchRequest => api.searchProducts.mock.calls.at(-1)![0];

async function mount() {
  // Fake timers that also follow the real clock, so the session restore inside renderWithSession can settle.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  view = await renderWithSession(createElement(SearchResults, { categories }));
}

async function wait(ms = 250) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

function requiredLabel(text: string): HTMLLabelElement {
  const label = Array.from(view.querySelectorAll('label')).find((element) => element.textContent === text);
  if (!label) throw new Error(`No label ${text}`);
  return label;
}

async function chooseByLabel(text: string, value: string) {
  const select = requiredElement<HTMLSelectElement>(view, `#${requiredLabel(text).htmlFor}`);
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return select;
}

beforeEach(() => {
  sessionStorage.clear();
  resetSearchForTests();
  api.searchProducts.mockReset();
  api.searchProducts.mockImplementation(async (request: SearchRequest) => pageOf(3, 3, request.page));
});

afterEach(async () => {
  vi.useRealTimers();
  await unmountAll();
});

describe('SearchResults', () => {
  it('shows only the prompt for a short query', async () => {
    writeSearch({ q: 'n' });
    await mount();
    await wait(1000);
    expect(heading()).toBe('Search');
    expect(view.textContent).toContain('Type at least 2 characters to search.');
    expect(view.querySelector('select, [role="alert"], nav, article')).toBeNull();
    expect(api.searchProducts).not.toHaveBeenCalled();
  });

  it('shows the normalized query, the count and the cards in API order', async () => {
    writeSearch({ q: '  napa   500 ' });
    await mount();
    await wait();
    expect(lastRequest()).toEqual({ q: 'napa 500', categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0 });
    expect(heading()).toBe('“napa 500”');
    expect(view.textContent).toContain('3 results');
    expect(names()).toEqual(['Napa 1', 'Napa 2', 'Napa 3']);
    expect(results()?.tagName).toBe('SECTION');
    expect(results()?.getAttribute('aria-label')).toBe('Search results');
    expect(view.textContent).not.toMatch(/stock|availab/i);
    expect(view.querySelector('nav')).toBeNull();
  });

  it('says 1 result for a single match', async () => {
    api.searchProducts.mockResolvedValue(pageOf(1));
    writeSearch({ q: 'napa' });
    await mount();
    await wait();
    expect(view.textContent).toContain('1 result');
    expect(view.textContent).not.toContain('1 results');
  });

  it.each([
    ['Category', categories[1].id, { categoryId: categories[1].id }],
    ['Price range', 'FROM_100_TO_500', { price: 'FROM_100_TO_500' }],
    ['Sort by', 'PRICE_DESC', { sort: 'PRICE_DESC' }],
  ])('the %s select sends its value and returns to the first page', async (label, value, change) => {
    writeSearch({ q: 'napa' });
    writeSearch({ page: 2 });
    await mount();
    await wait();
    expect(lastRequest().page).toBe(2);
    const select = await chooseByLabel(label, value);
    expect(select.tagName).toBe('SELECT');
    await wait();
    expect(lastRequest()).toEqual({ q: 'napa', categoryId: null, price: 'ANY', sort: 'BEST_MATCH', ...change, page: 0 });
    expect(readSearch()).toMatchObject({ ...change, page: 0 });
  });

  it('lists every category after All categories and maps it back to null', async () => {
    writeSearch({ q: 'napa', categoryId: categories[0].id });
    await mount();
    await wait();
    const select = requiredElement<HTMLSelectElement>(view, `#${requiredLabel('Category').htmlFor}`);
    expect(Array.from(select.options).map((option) => option.text)).toEqual(['All categories', 'Fever & pain', 'Antibiotics']);
    expect(select.value).toBe(categories[0].id);
    await chooseByLabel('Category', '');
    expect(readSearch().categoryId).toBeNull();
  });

  it('pages with Previous and Next buttons that are disabled at the edges and moves focus to the results', async () => {
    api.searchProducts.mockImplementation(async (request: SearchRequest) => pageOf(24, 30, request.page));
    writeSearch({ q: 'napa' });
    await mount();
    await wait();
    const pager = requiredElement(view, 'nav');
    expect(pager.getAttribute('aria-label')).toBe('Pagination');
    expect(Array.from(pager.querySelectorAll('span')).map((span) => span.textContent)).toContain('Page 1 of 2');
    expect(button('Previous')?.disabled).toBe(true);
    expect(button('Next')?.type).toBe('button');
    await act(async () => { button('Next')!.click(); });
    expect(readSearch().page).toBe(1);
    await wait();
    expect(lastRequest().page).toBe(1);
    expect(pager.textContent).toContain('Page 2 of 2');
    expect(button('Next')?.disabled).toBe(true);
    expect(document.activeElement).toBe(results());
    expect(results()?.tabIndex).toBe(-1);
    await act(async () => { button('Previous')!.click(); });
    await wait();
    expect(lastRequest().page).toBe(0);
    expect(document.activeElement).toBe(results());
  });

  it('caps the page count at 10', async () => {
    api.searchProducts.mockResolvedValue(pageOf(24, 500));
    writeSearch({ q: 'napa' });
    await mount();
    await wait();
    expect(view.querySelector('nav')?.textContent).toContain('Page 1 of 10');
  });

  it('keeps the old cards while loading and marks the results busy', async () => {
    writeSearch({ q: 'napa' });
    await mount();
    await wait();
    const next = deferred<SearchPage>();
    api.searchProducts.mockReturnValue(next.promise);
    await act(async () => writeSearch({ q: 'ace' }));
    expect(results()?.getAttribute('aria-busy')).toBe('true');
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Searching…');
    expect(names()).toEqual(['Napa 1', 'Napa 2', 'Napa 3']);
    expect(view.textContent).not.toContain('3 results');
    await wait();
    await act(async () => { next.resolve(pageOf(1)); await vi.advanceTimersByTimeAsync(0); });
    expect(results()?.getAttribute('aria-busy')).toBe('false');
    expect(requiredElement(view, '[role="status"]').textContent).toBe('');
    expect(names()).toEqual(['Napa 1']);
    expect(view.textContent).toContain('1 result');
  });

  it('shows no empty state for a new query while it loads', async () => {
    api.searchProducts.mockResolvedValueOnce(pageOf(0));
    writeSearch({ q: 'zz' });
    await mount();
    await wait();
    expect(view.textContent).toContain('No results for “zz”');
    await act(async () => writeSearch({ q: 'napa' }));
    expect(view.textContent).not.toContain('No results');
    expect(view.textContent).not.toContain('0 results');
    await wait();
    expect(names()).toEqual(['Napa 1', 'Napa 2', 'Napa 3']);
  });

  it('shows no earlier count above the error alert', async () => {
    writeSearch({ q: 'napa' });
    await mount();
    await wait();
    expect(view.textContent).toContain('3 results');
    api.searchProducts.mockRejectedValueOnce(new ApiError('REQUEST_FAILED', 0));
    await act(async () => writeSearch({ q: 'ace' }));
    await wait();
    expect(view.querySelector('[role="alert"]')).not.toBeNull();
    expect(view.textContent).not.toContain('3 results');
  });

  describe('focus after a page turn', () => {
    let outside: HTMLInputElement;
    beforeEach(() => {
      outside = document.body.appendChild(document.createElement('input'));
      api.searchProducts.mockImplementation(async (request: SearchRequest) => pageOf(24, 30, request.page));
    });
    afterEach(() => outside.remove());

    it('is dropped when the new page fails, so a later retry does not move focus', async () => {
      writeSearch({ q: 'napa' });
      await mount();
      await wait();
      api.searchProducts.mockRejectedValueOnce(new ApiError('REQUEST_FAILED', 0));
      await act(async () => { button('Next')!.click(); });
      await wait();
      expect(view.querySelector('[role="alert"]')).not.toBeNull();
      act(() => outside.focus());
      await act(async () => { button('Try again')!.click(); });
      await wait();
      expect(names()).toHaveLength(24);
      expect(document.activeElement).toBe(outside);
    });

    it('is dropped when the query changes before the page arrives', async () => {
      writeSearch({ q: 'napa' });
      await mount();
      await wait();
      await act(async () => { button('Next')!.click(); });
      act(() => outside.focus());
      await act(async () => writeSearch({ q: 'ace' }));
      await wait();
      expect(lastRequest()).toMatchObject({ q: 'ace', page: 0 });
      expect(names()).toHaveLength(24);
      expect(document.activeElement).toBe(outside);
    });
  });

  it('returns a restored page past the last result to the first page', async () => {
    api.searchProducts.mockImplementation(async (request: SearchRequest) =>
      request.page === 5 ? { items: [], page: 5, size: 24, totalItems: 30 } : pageOf(24, 30, request.page));
    writeSearch({ q: 'napa' });
    writeSearch({ page: 5 });
    await mount();
    await wait();
    await wait();
    expect(readSearch().page).toBe(0);
    expect(lastRequest().page).toBe(0);
    expect(view.textContent).not.toContain('No results');
    expect(view.querySelector('nav')?.textContent).toContain('Page 1 of 2');
  });

  it('shows the empty state with a link to the categories', async () => {
    api.searchProducts.mockResolvedValue(pageOf(0));
    writeSearch({ q: '<b>zz</b>' });
    await mount();
    await wait();
    expect(view.textContent).toContain('No results for “<b>zz</b>”');
    expect(view.querySelector('b')).toBeNull();
    const link = Array.from(view.querySelectorAll('a')).find((anchor) => anchor.textContent === 'Browse categories');
    expect(link?.getAttribute('href')).toBe('/categories');
    expect(view.querySelector('nav, article')).toBeNull();
  });

  it('shows an alert with Try again that searches again', async () => {
    api.searchProducts.mockRejectedValueOnce(new ApiError('REQUEST_FAILED', 0));
    writeSearch({ q: 'napa' });
    await mount();
    await wait();
    const alert = requiredElement(view, '[role="alert"]');
    expect(alert.textContent).toContain('Search couldn’t load');
    expect(view.querySelector('article')).toBeNull();
    await act(async () => { button('Try again')!.click(); });
    await wait();
    expect(api.searchProducts).toHaveBeenCalledTimes(2);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(names()).toEqual(['Napa 1', 'Napa 2', 'Napa 3']);
  });
});
