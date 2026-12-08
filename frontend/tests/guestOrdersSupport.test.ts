import type { APIRequestContext, APIResponse, Page, Response } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import {
  expectGuestPage, expectGuestResponse, expectSearchRequestBody, forbiddenGuestKeys, formatMobile, guestItemKeys,
  guestOrderRoutes, guestOrdersApi, guestOrdersCopy, guestOrdersPageSize, guestPageKeys, guestSearchResponseWhere,
  isGuestSearchRequest, placeAccountOrder, placeGuestOrder, searchGuestOrders, staffDetailVersion,
} from './browser/guestOrdersSupport';
import { apiUrl } from './browser/testApi';

// The Ticket 44 browser specs trust these helpers to tell an ordered, projection-exact, credential-free guest page from
// a leak or a drift: a sort check that compared `placedAt` strings, a key scan that missed a nested credential field, a
// body check that let an empty filter through, or a matcher that also took another staff route would let a real defect
// pass.

const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const idB = '9f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const tracking = 'MW-7K3Q-92XD';
const item = (overrides: Record<string, unknown> = {}) => ({
  id: idA, trackingNumber: tracking, placedAt: '2026-12-08T04:42:10.123456Z', recipientName: 'Nusrat Jahan',
  mobile: '01711000000', status: 'PLACED', total: '1480.00', ...overrides,
});
const page = (items: unknown[], overrides: Record<string, unknown> = {}) => ({
  items, page: 0, size: 20, totalItems: items.length, ...overrides,
});

function fakeResponse(status: number, body: unknown, headers: Record<string, string> = {}): APIResponse {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status: () => status, text: async () => text, json: async () => JSON.parse(text) as unknown,
    headers: () => ({ 'cache-control': 'no-store', 'x-request-id': 'request-1', ...headers }),
  } as unknown as APIResponse;
}

describe('contract', () => {
  it('keeps the key lists sorted and every projected key out of the forbidden list', () => {
    for (const keys of [guestPageKeys, guestItemKeys]) {
      expect(keys).toEqual([...keys].sort());
      expect(keys.filter((key) => forbiddenGuestKeys.includes(key))).toEqual([]);
    }
    expect(guestOrdersPageSize).toBe(20);
    for (const key of ['guestBindingHash', 'guestPasswordVerifier', 'placementId', 'requestFingerprint', 'email', 'username',
      'customerUserId', 'addresses']) {
      expect(forbiddenGuestKeys).toContain(key);
    }
  });

  it('names the route and page without a filter value and fills the copy templates', () => {
    expect(guestOrderRoutes.search).toBe('/api/staff/guest-orders/search');
    expect(guestOrderRoutes.page).toBe('/staff/guest-orders');
    expect(guestOrdersCopy.showing(21, 22, 22)).toBe('Showing 21–22 of 22');
    expect(guestOrdersCopy.columns).toHaveLength(5);
    expect(guestOrdersCopy.status.CONFIRMED).toBe('Confirmed');
  });

  it('formats a mobile as the form shows it and refuses anything but 11 digits', () => {
    expect(formatMobile('01711000000')).toBe('+880 1711-000000');
    for (const bad of ['1711000000', '017110000000', '+8801711000000', '0171100000a']) {
      expect(() => formatMobile(bad), bad).toThrow('11-digit');
    }
  });
});

describe('expectGuestPage', () => {
  const older = item({ id: idB, placedAt: '2026-12-08T04:42:10Z' });
  const newer = item({ placedAt: '2026-12-08T04:42:10.123456Z' });

  it('accepts newest first, comparing instants as times', () => {
    // '…10.123456Z' sorts before '…10Z' as a string but is the later instant.
    expect(expectGuestPage(page([newer, older]), { page: 0 }).items).toHaveLength(2);
    expect(() => expectGuestPage(page([older, newer]), { page: 0 })).toThrow();
  });

  it('breaks ties on equal placedAt strings by descending id', () => {
    const low = item({ id: idA });
    const high = item({ id: idB });
    expect(() => expectGuestPage(page([high, low]), { page: 0 })).not.toThrow();
    expect(() => expectGuestPage(page([low, high]), { page: 0 })).toThrow();
  });

  it('holds the item count to totalItems and a filtered page to its filter', () => {
    expect(() => expectGuestPage(page([item()], { totalItems: 5 }), { page: 0 })).toThrow();
    expect(() => expectGuestPage(page([], { page: 9, totalItems: 22 }), { page: 9 })).not.toThrow();
    expect(() => expectGuestPage(page([item()], { page: 1, totalItems: 22 }), { page: 1 })).toThrow();
    expect(() => expectGuestPage(page([], { totalItems: 0 }), { page: 0, mobile: '01711000000' })).not.toThrow();
    expect(() => expectGuestPage(page([item()]), { page: 0, mobile: '01711000000', trackingNumber: tracking })).not.toThrow();
    expect(() => expectGuestPage(page([item()]), { page: 0, mobile: '01811000000' })).toThrow();
    expect(() => expectGuestPage(page([item()]), { page: 0, trackingNumber: 'MW-7K3Q-92XE' })).toThrow();
  });

  it('refuses a wrong page, size, extra key, bad item and a nested forbidden key', () => {
    expect(() => expectGuestPage(page([item()]), { page: 1 })).toThrow();
    expect(() => expectGuestPage(page([item()], { size: 50 }), { page: 0 })).toThrow();
    expect(() => expectGuestPage({ ...page([item()]), counts: {} }, { page: 0 })).toThrow();
    for (const bad of [{ id: idA.toUpperCase() }, { trackingNumber: 'MW-7K3Q-92XI' }, { status: 'CANCELLED' },
      { mobile: '1711000000' }, { mobile: '+8801711000000' }, { total: '1480.0' }, { recipientName: '' },
      { recipientName: 'x'.repeat(101) }, { placedAt: '2026-12-08T10:42:10+06:00' }]) {
      expect(() => expectGuestPage(page([item(bad)]), { page: 0 }), JSON.stringify(bad)).toThrow();
    }
    for (const key of forbiddenGuestKeys) {
      expect(() => expectGuestPage(page([{ ...item(), [key]: 'x' }]), { page: 0 }), key).toThrow();
    }
    expect(() => expectGuestPage(page([item()], { meta: { guestPasswordVerifier: 'x' } }), { page: 0 })).toThrow();
  });

  it('reads a private answer and refuses a password verifier in its text, caching or a cookie', async () => {
    await expect(expectGuestResponse(fakeResponse(200, page([item()])), { page: 0 })).resolves.toMatchObject({ totalItems: 1 });
    await expect(expectGuestResponse(fakeResponse(200, page([item({ recipientName: '$argon2id$v=19' })])), { page: 0 }))
      .rejects.toThrow();
    await expect(expectGuestResponse(fakeResponse(200, page([]), { 'cache-control': 'max-age=60' }), { page: 0 }))
      .rejects.toThrow();
    await expect(expectGuestResponse(fakeResponse(200, page([]), { 'set-cookie': 'a=b' }), { page: 0 })).rejects.toThrow();
  });
});

describe('request body', () => {
  it('accepts only normalized filters and a page, never an empty or unknown key', () => {
    expect(expectSearchRequestBody('{}')).toEqual({});
    expect(expectSearchRequestBody('{"mobile":"01711000000","trackingNumber":"MW-7K3Q-92XD","page":2}'))
      .toEqual({ mobile: '01711000000', trackingNumber: 'MW-7K3Q-92XD', page: 2 });
    for (const bad of [null, '[]', '{"mobile":""}', '{"mobile":"+880 1711-000000"}', '{"trackingNumber":"mw-7k3q-92xd"}',
      '{"trackingNumber":null}', '{"page":-1}', '{"page":"0"}', '{"size":20}']) {
      expect(() => expectSearchRequestBody(bad), String(bad)).toThrow();
    }
  });
});

describe('API client', () => {
  it('sends the Bearer token, the JSON body as written and no CSRF header', async () => {
    const post = vi.fn(async () => fakeResponse(200, page([])));
    const request = { post } as unknown as Pick<APIRequestContext, 'post'>;
    await searchGuestOrders(request, 'token-1', { mobile: '01711000000' });
    await searchGuestOrders(request, null, '{"mobile":', null);
    await searchGuestOrders(request, 'token-1', '{}', 'text/plain');
    expect(post.mock.calls).toEqual([
      [`${apiUrl}/api/staff/guest-orders/search`,
        { headers: { Authorization: 'Bearer token-1', 'Content-Type': 'application/json' }, data: '{"mobile":"01711000000"}' }],
      [`${apiUrl}/api/staff/guest-orders/search`, { headers: {}, data: '{"mobile":' }],
      [`${apiUrl}/api/staff/guest-orders/search`,
        { headers: { Authorization: 'Bearer token-1', 'Content-Type': 'text/plain' }, data: '{}' }],
    ]);
  });

  it('sends over a session, with an optional explicit token or content type', async () => {
    const call = vi.fn(async () => fakeResponse(200, page([])));
    const api = guestOrdersApi({ call } as unknown as ApiSession);
    await api.search({ page: 1 });
    await api.search('x=1', { contentType: 'application/x-www-form-urlencoded', token: null });
    expect(call.mock.calls).toEqual([
      ['POST', '/api/staff/guest-orders/search', { data: '{"page":1}', headers: { 'Content-Type': 'application/json' } }],
      ['POST', '/api/staff/guest-orders/search',
        { data: 'x=1', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, token: null }],
    ]);
  });

  it('reads the version of a staff detail and refuses a missing one', async () => {
    const detail = (body: unknown) => ({ call: vi.fn(async () => fakeResponse(200, body)) } as unknown as ApiSession);
    await expect(staffDetailVersion(detail({ version: 3 }), idA)).resolves.toBe(3);
    await expect(staffDetailVersion(detail({ version: '3' }), idA)).rejects.toThrow();
    await expect(staffDetailVersion(detail({}), idA)).rejects.toThrow();
  });

  it('exports the thin placement wrappers', () => {
    expect(typeof placeGuestOrder).toBe('function');
    expect(typeof placeAccountOrder).toBe('function');
  });
});

describe('request matcher and waiter', () => {
  const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

  it('takes only the search POST on the API origin', () => {
    expect(isGuestSearchRequest(at('/api/staff/guest-orders/search'), 'POST')).toBe(true);
    expect(isGuestSearchRequest(at('/api/staff/guest-orders/search'), 'GET')).toBe(false);
    expect(isGuestSearchRequest(at('/api/staff/guest-orders/search', 'http://example.test'), 'POST')).toBe(false);
    expect(isGuestSearchRequest(at('/api/staff/orders'), 'POST')).toBe(false);
    expect(isGuestSearchRequest(at('/api/staff/guest-orders/search/'), 'POST')).toBe(false);
  });

  it('waits for the next answered response, skipping a 401', () => {
    const predicates: ((response: Response) => boolean)[] = [];
    const fakePage = {
      waitForResponse: (predicate: (response: Response) => boolean) => { predicates.push(predicate); return Promise.resolve(); },
    } as unknown as Page;
    void guestSearchResponseWhere(fakePage);
    const answer = (status: number, requestPath: string, method = 'POST') => ({
      status: () => status, url: () => `${apiUrl}${requestPath}`, request: () => ({ method: () => method }),
    }) as unknown as Response;
    const [search] = predicates;
    expect(search(answer(200, '/api/staff/guest-orders/search'))).toBe(true);
    expect(search(answer(400, '/api/staff/guest-orders/search'))).toBe(true);
    expect(search(answer(401, '/api/staff/guest-orders/search'))).toBe(false);
    expect(search(answer(200, '/api/staff/orders'))).toBe(false);
  });
});
