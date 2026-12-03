'use client';

import { useEffect, useState } from 'react';
import {
  normalizeQuery, searchMinLength, searchProducts, type SearchPage, type SearchRequest,
} from '../lib/productSearch';

export type SearchStatus = 'short' | 'loading' | 'ready' | 'error';

type Outcome = { key: string; data: SearchPage | null; failed: boolean };
const noOutcome: Outcome = { key: '', data: null, failed: false };

/**
 * Searches as the Customer types: waits for a pause (250 ms), cancels the request in flight when the input changes and
 * drops any answer that is not for the latest input. While a newer request loads, the previous data stays; after a
 * short query nothing earlier is kept. Requests that differ only in spacing are the same request.
 */
export function useProductSearch(
  request: SearchRequest | null,
  options: { delayMs?: number; search?: typeof searchProducts } = {},
): { status: SearchStatus; data: SearchPage | null; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome>(noOutcome);
  const q = request === null ? '' : normalizeQuery(request.q);
  const short = request === null || q.length < searchMinLength;
  const key = short ? '' : `${attempt}:${JSON.stringify({ ...request, q })}`;
  const delayMs = options.delayMs ?? 250;
  const search = options.search ?? searchProducts;

  // A short query forgets the earlier answer, so the next query starts as plain loading (state adjusted during render).
  if (short && outcome !== noOutcome) setOutcome(noOutcome);

  useEffect(() => {
    if (key === '') return undefined;
    const sent = JSON.parse(key.slice(key.indexOf(':') + 1)) as SearchRequest;
    let current = true;
    let controller: AbortController | undefined;
    const timer = setTimeout(() => {
      controller = new AbortController();
      search(sent, controller.signal).then(
        (data) => { if (current) setOutcome({ key, data, failed: false }); },
        () => { if (current) setOutcome((previous) => ({ key, data: previous.data, failed: true })); },
      );
    }, delayMs);
    return () => {
      current = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [key, delayMs, search]);

  const retry = () => setAttempt((value) => value + 1);
  if (short) return { status: 'short', data: null, retry };
  const status: SearchStatus = outcome.key !== key ? 'loading' : outcome.failed ? 'error' : 'ready';
  return { status, data: outcome.data, retry };
}
