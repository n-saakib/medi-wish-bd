'use client';

import { useSyncExternalStore } from 'react';
import {
  searchMaxLength, searchMaxPages, searchPrices, searchSorts, type SearchPrice, type SearchSort,
} from '../lib/productSearch';
import { publicIdPattern } from '../lib/publicCards';

/**
 * The one search state shared by the header box and `/search`: kept in memory and in one `sessionStorage` entry so a
 * reload keeps it. It is never put in a URL, a cookie or local storage (the text is a medicine search), and it is
 * cleared when a session ends, so the next person on a shared device does not see it.
 */
export type SearchState = { q: string; categoryId: string | null; price: SearchPrice; sort: SearchSort; page: number };
export const searchStorageKey = 'mediwish.search';
export const emptySearch: SearchState = { q: '', categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0 };

let current: SearchState | null = null;
const listeners = new Set<() => void>();

/** The stored entry when every field is valid; otherwise the empty state. */
export function parseStoredSearch(raw: string | null): SearchState {
  if (raw === null) return emptySearch;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return emptySearch;
  }
  if (typeof value !== 'object' || value === null) return emptySearch;
  const { q, categoryId, price, sort, page } = value as Record<string, unknown>;
  if (typeof q !== 'string' || q.length > searchMaxLength
    || !(categoryId === null || (typeof categoryId === 'string' && publicIdPattern.test(categoryId)))
    || !searchPrices.includes(price as SearchPrice) || !searchSorts.includes(sort as SearchSort)
    || !Number.isInteger(page) || (page as number) < 0 || (page as number) >= searchMaxPages) return emptySearch;
  return { q, categoryId, price: price as SearchPrice, sort: sort as SearchSort, page: page as number };
}

/** The current state; the same object until the next write, as `useSyncExternalStore` requires. */
export function readSearch(): SearchState {
  if (current === null) {
    try {
      current = parseStoredSearch(sessionStorage.getItem(searchStorageKey));
    } catch {
      current = emptySearch;
    }
  }
  return current;
}

/** Applies a change; a new query, category, price or sort without an explicit `page` returns to the first page. */
export function writeSearch(change: Partial<SearchState>): void {
  const next = { ...readSearch(), ...change };
  if (change.page === undefined && (change.q !== undefined || change.categoryId !== undefined
    || change.price !== undefined || change.sort !== undefined)) next.page = 0;
  current = next;
  try {
    sessionStorage.setItem(searchStorageKey, JSON.stringify(next));
  } catch {
    // Storage blocked or full: the search still works for this page view.
  }
  for (const listener of listeners) listener();
}

/** Forgets the search in memory and in `sessionStorage`; the header box and `/search` show the empty state. */
export function clearSearch(): void {
  current = emptySearch;
  try {
    sessionStorage.removeItem(searchStorageKey);
  } catch {
    // Storage blocked: nothing was stored.
  }
  for (const listener of listeners) listener();
}

export function subscribeSearch(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const serverSnapshot = () => emptySearch;

/** The shared state; the server render and hydration see the empty state, then the stored one. */
export function useSearchState(): SearchState {
  return useSyncExternalStore(subscribeSearch, readSearch, serverSnapshot);
}

/** Forgets the in-memory state and listeners, so a test starts from `sessionStorage` again. */
export function resetSearchForTests(): void {
  current = null;
  listeners.clear();
}
