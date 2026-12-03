// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicCard } from '../src/lib/publicCards';
import type { SearchPage } from '../src/lib/productSearch';
import { HeaderSearch } from '../src/storefront/HeaderSearch';
import { readSearch, resetSearchForTests, writeSearch } from '../src/storefront/searchState';
import { renderWithSession, requiredElement, setInputValue, unmountAll } from './renderWithSession';

const navigation = vi.hoisted(() => ({ pathname: '/', push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: navigation.push }),
}));
const api = vi.hoisted(() => ({ searchProducts: vi.fn() }));
vi.mock('../src/lib/productSearch', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/lib/productSearch')>(),
  searchProducts: api.searchProducts,
}));

const cardAt = (index: number, change: Partial<PublicCard> = {}): PublicCard => ({
  id: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e0${index}`,
  name: `Napa ${index}`,
  genericName: index === 2 ? null : 'Paracetamol',
  saleUnit: 'Strip of 10 tablets',
  image: null,
  price: { sellingPrice: '120.00', mrp: null, price: '95.00', saving: '25.00', discount: null },
  ...change,
});
const pageOf = (items: PublicCard[]): SearchPage => ({ items, page: 0, size: 24, totalItems: items.length });

let view: HTMLElement;
const input = () => requiredElement<HTMLInputElement>(view, 'input');
const list = () => view.querySelector('[role="listbox"]');
const options = () => Array.from(view.querySelectorAll<HTMLElement>('[role="option"]'));

async function mount() {
  // Fake timers that also follow the real clock, so the session restore inside renderWithSession can settle.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  view = await renderWithSession(createElement(HeaderSearch));
}

async function type(text: string) {
  act(() => input().focus());
  setInputValue(view, 'input', text);
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
}

function press(key: string) {
  act(() => { input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
}

beforeEach(() => {
  sessionStorage.clear();
  resetSearchForTests();
  navigation.pathname = '/';
  navigation.push.mockReset();
  api.searchProducts.mockReset();
  api.searchProducts.mockResolvedValue(pageOf(Array.from({ length: 7 }, (_, index) => cardAt(index + 1))));
});

afterEach(async () => {
  vi.useRealTimers();
  await unmountAll();
});

describe('HeaderSearch', () => {
  it('is a search form with a labelled combobox and a named submit button', async () => {
    await mount();
    const form = requiredElement<HTMLFormElement>(view, 'form');
    expect(form.getAttribute('role')).toBe('search');
    expect(form.getAttribute('action')).toBeNull();
    expect(form.getAttribute('method')).toBeNull();
    expect(input().getAttribute('role')).toBe('combobox');
    expect(requiredElement(view, `label[for="${input().id}"]`).textContent).toBe('Search products');
    expect(input().getAttribute('aria-autocomplete')).toBe('list');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(input().getAttribute('aria-controls')).toBe('header-search-list');
    expect(input().maxLength).toBe(100);
    expect(requiredElement(view, 'button[type="submit"]').getAttribute('aria-label')).toBe('Search');
    expect(list()).toBeNull();
  });

  it('writes the typed text to the store and shows five suggestions plus See all results', async () => {
    await mount();
    await type('napa');
    expect(readSearch().q).toBe('napa');
    expect(api.searchProducts).toHaveBeenCalledTimes(1);
    expect(api.searchProducts.mock.calls[0][0]).toEqual({ q: 'napa', categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0 });
    expect(list()?.getAttribute('aria-label')).toBe('Suggestions');
    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(options()).toHaveLength(6);
    expect(options()[0].textContent).toContain('Napa 1');
    expect(options()[0].textContent).toContain('Paracetamol · Strip of 10 tablets');
    expect(options()[0].textContent).toContain('৳95.00');
    expect(options()[1].textContent).not.toContain('·');
    expect(options()[5].textContent).toBe('See all results');
    expect(options().every((option) => option.id)).toBe(true);
  });

  it('announces Searching through a polite live region that is not a second status role on the page', async () => {
    let finish: (page: SearchPage) => void = () => {};
    api.searchProducts.mockReturnValue(new Promise<SearchPage>((resolve) => { finish = resolve; }));
    await mount();
    expect(view.querySelector('[role="status"]')).toBeNull();
    const live = requiredElement<HTMLElement>(view, '[aria-live="polite"]');
    expect(live.textContent).toBe('');
    await type('para');
    expect(live.textContent).toBe('Searching…');
    await act(async () => { finish(pageOf([])); await vi.advanceTimersByTimeAsync(0); });
    expect(live.textContent).toBe('');
  });

  it('shows only See all results for no matches', async () => {
    api.searchProducts.mockResolvedValue(pageOf([]));
    await mount();
    await type('zzzz');
    expect(options().map((option) => option.textContent)).toEqual(['See all results']);
  });

  it('moves the active option with wrapping arrow keys and follows it with aria-activedescendant', async () => {
    await mount();
    await type('napa');
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
    press('ArrowDown');
    expect(options()[0].getAttribute('aria-selected')).toBe('true');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[0].id);
    press('ArrowUp');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[5].id);
    press('ArrowDown');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[0].id);
    press('ArrowDown');
    expect(options().filter((option) => option.getAttribute('aria-selected') === 'true')).toEqual([options()[1]]);
  });

  it('Enter on an active Product opens it', async () => {
    await mount();
    await type('napa');
    press('ArrowDown');
    press('ArrowDown');
    press('Enter');
    expect(navigation.push).toHaveBeenCalledWith(`/products/${cardAt(2).id}`);
    expect(list()).toBeNull();
  });

  it('Enter with no active option, the submit button and See all results open exactly /search', async () => {
    await mount();
    await type('napa');
    press('Enter');
    expect(navigation.push).toHaveBeenLastCalledWith('/search');
    await act(async () => {
      requiredElement<HTMLFormElement>(view, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(navigation.push).toHaveBeenLastCalledWith('/search');
    await type('napa 5');
    const seeAll = options().at(-1)!;
    const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { seeAll.dispatchEvent(mouse); });
    expect(mouse.defaultPrevented).toBe(true);
    expect(navigation.push).toHaveBeenLastCalledWith('/search');
    expect(navigation.push.mock.calls.flat().every((url) => url === '/search')).toBe(true);
  });

  it('a mouse choice of a Product opens it', async () => {
    await mount();
    await type('napa');
    act(() => { options()[2].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
    expect(navigation.push).toHaveBeenCalledWith(`/products/${cardAt(3).id}`);
  });

  it('Escape closes the list and keeps the text; ArrowDown reopens it', async () => {
    await mount();
    await type('napa');
    press('ArrowDown');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => { input().dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(list()).toBeNull();
    expect(input().value).toBe('napa');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
    press('ArrowDown');
    expect(list()).not.toBeNull();
  });

  it('closes the list when the input loses focus', async () => {
    await mount();
    await type('napa');
    act(() => input().blur());
    expect(list()).toBeNull();
  });

  it('sends nothing and shows no list on /search', async () => {
    navigation.pathname = '/search';
    await mount();
    await type('napa');
    expect(readSearch().q).toBe('napa');
    expect(api.searchProducts).not.toHaveBeenCalled();
    expect(list()).toBeNull();
    press('Enter');
    await act(async () => {
      requiredElement<HTMLFormElement>(view, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('sends a stored query only once the input is focused', async () => {
    writeSearch({ q: 'napa' });
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(api.searchProducts).not.toHaveBeenCalled();
    expect(input().value).toBe('napa');
    act(() => input().focus());
    await act(async () => { await vi.advanceTimersByTimeAsync(249); });
    expect(api.searchProducts).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(api.searchProducts).toHaveBeenCalledTimes(1);
    expect(list()).not.toBeNull();
  });

  it('ignores a non-primary mouse button on an option', async () => {
    await mount();
    await type('napa');
    act(() => { options()[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2 })); });
    act(() => { options().at(-1)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 1 })); });
    expect(navigation.push).not.toHaveBeenCalled();
    expect(list()).not.toBeNull();
  });

  it('ignores Enter while an input method is composing', async () => {
    await mount();
    await type('napa');
    press('ArrowDown');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true });
    act(() => { input().dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(false);
    expect(navigation.push).not.toHaveBeenCalled();
    expect(list()).not.toBeNull();
  });

  it('renders a Product name with markup as text', async () => {
    api.searchProducts.mockResolvedValue(pageOf([cardAt(1, { name: '<img src=x onerror="window.__t19=1">Napa' })]));
    await mount();
    await type('napa');
    expect(view.querySelector('img')).toBeNull();
    expect(options()[0].textContent).toContain('<img src=x');
  });

  it('never puts the typed text in a pushed URL', async () => {
    await mount();
    await type('secret napa');
    press('Enter');
    press('ArrowDown');
    press('Enter');
    for (const [url] of navigation.push.mock.calls) {
      expect(url).not.toContain('secret');
      expect(url).not.toMatch(/[?#]/);
    }
  });
});
