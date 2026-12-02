// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import type { SearchPage, SearchRequest } from '../src/lib/productSearch';
import { useProductSearch } from '../src/storefront/useProductSearch';
import { deferred } from './fakeApi';

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });

type Result = ReturnType<typeof useProductSearch>;
type Call = { request: SearchRequest; signal: AbortSignal; answer: ReturnType<typeof deferred<SearchPage>> };

const pageFor = (name: string): SearchPage => ({
  items: [{
    id: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01', name, genericName: null, saleUnit: 'Strip of 10 tablets', image: null,
    price: { sellingPrice: '12.00', mrp: null, price: '12.00', saving: '0.00', discount: null },
  }],
  page: 0, size: 24, totalItems: 1,
});
const request = (q: string): SearchRequest => ({ q, categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0 });

let root: Root;
let latest: Result;
let calls: Call[];
let search: ReturnType<typeof vi.fn>;
let renders: number;

function record(result: Result) {
  latest = result;
  renders += 1;
}

/** Reports every committed result; an effect without dependencies runs after each render. */
function Probe({ value }: { value: SearchRequest | null }) {
  const result = useProductSearch(value, { search: search as never });
  useEffect(() => record(result));
  return null;
}

async function render(value: SearchRequest | null) {
  await act(async () => { root.render(createElement(Probe, { value })); });
}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function settleCall(call: Call, outcome: SearchPage | Error) {
  await act(async () => {
    if (outcome instanceof Error) call.answer.reject(outcome);
    else call.answer.resolve(outcome);
    await vi.advanceTimersByTimeAsync(0);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  renders = 0;
  search = vi.fn((value: SearchRequest, signal: AbortSignal) => {
    const answer = deferred<SearchPage>();
    calls.push({ request: value, signal, answer });
    return answer.promise;
  });
  root = createRoot(document.createElement('div'));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe('useProductSearch', () => {
  it('sends nothing and reports short for null or fewer than two characters', async () => {
    await render(null);
    expect(latest).toMatchObject({ status: 'short', data: null });
    await render(request(' n '));
    await advance(1000);
    expect(latest.status).toBe('short');
    expect(search).not.toHaveBeenCalled();
  });

  it('debounces quick changes into one request after 250 ms', async () => {
    await render(request('na'));
    await advance(100);
    await render(request('nap'));
    await advance(100);
    await render(request('napa'));
    expect(latest.status).toBe('loading');
    await advance(249);
    expect(search).not.toHaveBeenCalled();
    await advance(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(calls[0].request.q).toBe('napa');
    await settleCall(calls[0], pageFor('Napa'));
    expect(latest).toMatchObject({ status: 'ready', data: pageFor('Napa') });
  });

  it('aborts the request in flight when the input changes', async () => {
    await render(request('napa'));
    await advance(250);
    expect(calls[0].signal.aborted).toBe(false);
    await render(request('napa 5'));
    expect(calls[0].signal.aborted).toBe(true);
  });

  it('never replaces newer data with an older response that arrives later', async () => {
    // The fake ignores cancellation, so the older answer really arrives after the newer one.
    await render(request('napa'));
    await advance(250);
    await render(request('ace'));
    await advance(250);
    expect(calls.map((call) => call.request.q)).toEqual(['napa', 'ace']);
    await settleCall(calls[1], pageFor('Ace'));
    await settleCall(calls[0], pageFor('Napa'));
    expect(latest).toMatchObject({ status: 'ready', data: pageFor('Ace') });
  });

  it('keeps the previous data while the next request loads', async () => {
    await render(request('napa'));
    await advance(250);
    await settleCall(calls[0], pageFor('Napa'));
    await render(request('ace'));
    expect(latest).toMatchObject({ status: 'loading', data: pageFor('Napa') });
    await advance(250);
    expect(latest).toMatchObject({ status: 'loading', data: pageFor('Napa') });
  });

  it('reports a failure as error and retry sends again', async () => {
    await render(request('napa'));
    await advance(250);
    await settleCall(calls[0], new ApiError('REQUEST_FAILED', 0));
    expect(latest.status).toBe('error');
    await act(async () => latest.retry());
    expect(latest.status).toBe('loading');
    await advance(250);
    expect(calls).toHaveLength(2);
    await settleCall(calls[1], pageFor('Napa'));
    expect(latest).toMatchObject({ status: 'ready', data: pageFor('Napa') });
  });

  it('treats spacing-only changes as the same request and sends the normalized text', async () => {
    await render(request(' napa'));
    await advance(250);
    await settleCall(calls[0], pageFor('Napa'));
    await render(request('napa  '));
    await advance(1000);
    expect(calls.map((call) => call.request.q)).toEqual(['napa']);
    expect(latest).toMatchObject({ status: 'ready', data: pageFor('Napa') });
  });

  it.each([
    ['results', pageFor('Napa')],
    ['an error', new ApiError('REQUEST_FAILED', 0)],
  ])('starts clean after a short query instead of showing earlier %s', async (_name, outcome) => {
    await render(request('napa'));
    await advance(250);
    await settleCall(calls[0], outcome);
    await render(request('n'));
    expect(latest).toMatchObject({ status: 'short', data: null });
    await render(request('ace'));
    expect(latest).toMatchObject({ status: 'loading', data: null });
    await render(request('napa'));
    expect(latest).toMatchObject({ status: 'loading', data: null });
  });

  it('aborts on unmount and sets no state afterwards', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await render(request('napa'));
    await advance(250);
    await act(async () => root.unmount());
    expect(calls[0].signal.aborted).toBe(true);
    const before = renders;
    await settleCall(calls[0], pageFor('Napa'));
    expect(renders).toBe(before);
    expect(errors).not.toHaveBeenCalled();
    root = createRoot(document.createElement('div'));
  });
});
