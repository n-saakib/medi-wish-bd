// @vitest-environment jsdom
import { act, createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSearch, emptySearch, parseStoredSearch, readSearch, resetSearchForTests, searchStorageKey, subscribeSearch, useSearchState, writeSearch,
} from '../src/storefront/searchState';

const categoryId = '5f0e1b7a-9a7d-4f0f-8c33-2a7f6c9d2b02';
const stored = () => JSON.parse(sessionStorage.getItem(searchStorageKey) ?? 'null');

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  resetSearchForTests();
});
afterEach(() => vi.restoreAllMocks());

describe('search state store', () => {
  it('starts empty', () => {
    expect(readSearch()).toEqual(emptySearch);
    expect(emptySearch).toEqual({ q: '', categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0 });
    expect(searchStorageKey).toBe('mediwish.search');
  });

  it('stores the state as JSON in sessionStorage only', () => {
    writeSearch({ q: 'napa' });
    expect(readSearch().q).toBe('napa');
    expect(stored()).toEqual({ ...emptySearch, q: 'napa' });
    expect(localStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  it('clears the state in memory and in sessionStorage and tells subscribers', () => {
    writeSearch({ q: 'napa', categoryId, page: 2 });
    const listener = vi.fn();
    subscribeSearch(listener);
    clearSearch();
    expect(readSearch()).toEqual(emptySearch);
    expect(sessionStorage.getItem(searchStorageKey)).toBeNull();
    expect(listener).toHaveBeenCalledOnce();
    resetSearchForTests();
    expect(readSearch()).toEqual(emptySearch);
  });

  it('loads the stored state once', () => {
    sessionStorage.setItem(searchStorageKey, JSON.stringify({ q: 'napa', categoryId, price: 'OVER_500', sort: 'PRICE_DESC', page: 3 }));
    resetSearchForTests();
    expect(readSearch()).toEqual({ q: 'napa', categoryId, price: 'OVER_500', sort: 'PRICE_DESC', page: 3 });
  });

  it.each([
    ['q', { q: 'ace' }],
    ['categoryId', { categoryId }],
    ['price', { price: 'UNDER_100' as const }],
    ['sort', { sort: 'PRICE_ASC' as const }],
  ])('a change of %s resets the page', (_name, change) => {
    writeSearch({ q: 'napa', page: 4 });
    expect(readSearch().page).toBe(4);
    writeSearch(change);
    expect(readSearch()).toMatchObject({ ...change, page: 0 });
  });

  it('a page change keeps the rest', () => {
    writeSearch({ q: 'napa', categoryId, price: 'OVER_500', sort: 'PRICE_ASC' });
    writeSearch({ page: 2 });
    expect(readSearch()).toEqual({ q: 'napa', categoryId, price: 'OVER_500', sort: 'PRICE_ASC', page: 2 });
  });

  it('returns the same object until a write', () => {
    const first = readSearch();
    expect(readSearch()).toBe(first);
    writeSearch({ q: 'napa' });
    const second = readSearch();
    expect(second).not.toBe(first);
    expect(readSearch()).toBe(second);
  });

  it('notifies listeners until they unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSearch(listener);
    writeSearch({ q: 'napa' });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    writeSearch({ q: 'napa 500' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps working when sessionStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readSearch()).toEqual(emptySearch);
    expect(() => writeSearch({ q: 'napa' })).not.toThrow();
    expect(readSearch().q).toBe('napa');
  });
});

describe('parseStoredSearch', () => {
  const valid = { q: 'napa', categoryId, price: 'ANY', sort: 'BEST_MATCH', page: 9 };

  it('accepts a valid entry', () => {
    expect(parseStoredSearch(JSON.stringify(valid))).toEqual(valid);
    expect(parseStoredSearch(JSON.stringify({ ...valid, categoryId: null, q: 'x'.repeat(100) })))
      .toEqual({ ...valid, categoryId: null, q: 'x'.repeat(100) });
  });

  it.each([
    ['nothing', null],
    ['invalid JSON', '{q:'],
    ['an array', '[]'],
    ['a number q', JSON.stringify({ ...valid, q: 5 })],
    ['a missing field', JSON.stringify({ q: 'napa', categoryId: null, price: 'ANY', sort: 'BEST_MATCH' })],
    ['an unknown price', JSON.stringify({ ...valid, price: 'CHEAP' })],
    ['an unknown sort', JSON.stringify({ ...valid, sort: 'NAME' })],
    ['an upper-case id', JSON.stringify({ ...valid, categoryId: categoryId.toUpperCase() })],
    ['a malformed id', JSON.stringify({ ...valid, categoryId: 'abc' })],
    ['page 10', JSON.stringify({ ...valid, page: 10 })],
    ['a negative page', JSON.stringify({ ...valid, page: -1 })],
    ['a fractional page', JSON.stringify({ ...valid, page: 1.5 })],
    ['a 101-character q', JSON.stringify({ ...valid, q: 'x'.repeat(101) })],
  ])('returns the empty state for %s', (_name, raw) => {
    expect(parseStoredSearch(raw)).toEqual(emptySearch);
  });
});

describe('useSearchState hydration (V-12)', () => {
  function StoredQuery() {
    return createElement('output', null, useSearchState().q);
  }

  it('renders the empty state on the server and the stored state after hydration without an error', async () => {
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });
    sessionStorage.setItem(searchStorageKey, JSON.stringify({ ...emptySearch, q: 'napa' }));
    const container = document.createElement('div');
    container.innerHTML = renderToString(createElement(StoredQuery));
    expect(container.textContent).toBe('');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const recoverable = vi.fn();
    const root = await act(async () => hydrateRoot(container, createElement(StoredQuery), { onRecoverableError: recoverable }));
    expect(container.textContent).toBe('napa');
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    await act(async () => writeSearch({ q: 'ace' }));
    expect(container.textContent).toBe('ace');
    await act(async () => root.unmount());
  });
});
