import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cancelTrackedOrder, endTrackedOrder, isGuestPasswordInput, loadTrackedOrder, lookupGuestOrder, normalizeTrackingNumber,
  requestTrackedRefund,
} from '../src/lib/guestTracking';
import { apiErrorResponse, apiRoutes, orderDetailBody } from './fakeApi';

type Routes = Parameters<typeof apiRoutes>[0];

const { id, ...tracked } = orderDetailBody(3);
const pair = { trackingNumber: 'mw-7k3q-92xd ', password: 'h4f7-pq2m-x9qz' };
const options = (routes: Routes) => {
  const api = apiRoutes(routes);
  return { api, options: { baseUrl: 'https://api.example.test', fetch: api.fetch } };
};

afterEach(() => vi.restoreAllMocks());

describe('guest tracking requests (U-F2)', () => {
  it('sends the lookup as JSON with the CSRF header and credentials, and no Authorization', async () => {
    const { api, options: client } = options({ '/api/guest-orders/lookup': () => new Response(null, { status: 204 }) });
    await expect(lookupGuestOrder('csrf-token', pair, client)).resolves.toBe('opened');
    const [request] = api.requests;
    expect(request.method).toBe('POST');
    expect(request.credentials).toBe('include');
    expect(request.headers.get('X-XSRF-TOKEN')).toBe('csrf-token');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(request.headers.has('Authorization')).toBe(false);
    expect(new URL(request.url).search).toBe('');
    await expect(request.json()).resolves.toEqual(pair);
  });

  it.each([
    [401, 'AUTHENTICATION_FAILED', 'mismatch'],
    [429, 'TOO_MANY_ATTEMPTS', 'limited'],
    [400, 'INVALID_REQUEST', 'invalid'],
  ])('maps a %i lookup to %s', async (status, code, outcome) => {
    const answer = apiErrorResponse(status, code);
    const { options: client } = options({ '/api/guest-orders/lookup': () => answer });
    await expect(lookupGuestOrder('csrf', pair, client)).resolves.toBe(outcome);
    expect(answer.bodyUsed, 'the refusal body is read to its end').toBe(true);
  });

  it.each([
    ['a 403', () => apiErrorResponse(403, 'ACCESS_DENIED'), { code: 'ACCESS_DENIED', status: 403 }],
    ['a 5xx', () => apiErrorResponse(503, 'SERVICE_UNAVAILABLE'), { code: 'SERVICE_UNAVAILABLE', status: 503 }],
    ['a network failure', () => { throw new TypeError('offline'); }, { code: 'REQUEST_FAILED', status: 0 }],
  ])('throws a bounded error for %s lookup', async (_, route, error) => {
    const { options: client } = options({ '/api/guest-orders/lookup': route });
    await expect(lookupGuestOrder('csrf', pair, client)).rejects.toMatchObject(error);
  });

  it('reads the tracked Order with credentials and no Authorization', async () => {
    const { api, options: client } = options({ '/api/guest-orders/current': () => Response.json(tracked) });
    await expect(loadTrackedOrder(client)).resolves.toEqual({ kind: 'found', order: tracked });
    expect(api.requests[0].method).toBe('GET');
    expect(api.requests[0].credentials).toBe('include');
    expect(api.requests[0].headers.has('Authorization')).toBe(false);
  });

  it('reads a 401 as noAccess and refuses an invalid, id-carrying or oversized body', async () => {
    await expect(loadTrackedOrder(options({ '/api/guest-orders/current': () => apiErrorResponse(401, 'AUTHENTICATION_REQUIRED') })
      .options)).resolves.toEqual({ kind: 'noAccess' });
    for (const body of [{ ...tracked, status: 'SHIPPED' }, { id, ...tracked }, { ...tracked, note: 'x'.repeat(70_000) }]) {
      await expect(loadTrackedOrder(options({ '/api/guest-orders/current': () => Response.json(body) }).options))
        .rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
    }
    await expect(loadTrackedOrder(options({ '/api/guest-orders/current': () => apiErrorResponse(500, 'INTERNAL_ERROR') }).options))
      .rejects.toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
  });

  it('ends access with DELETE and the CSRF header; only a 204 counts', async () => {
    const { api, options: client } = options({ '/api/guest-orders/current': () => new Response(null, { status: 204 }) });
    await expect(endTrackedOrder('csrf-token', client)).resolves.toBeUndefined();
    expect(api.requests[0].method).toBe('DELETE');
    expect(api.requests[0].credentials).toBe('include');
    expect(api.requests[0].headers.get('X-XSRF-TOKEN')).toBe('csrf-token');
    await expect(endTrackedOrder('csrf', options({ '/api/guest-orders/current': () => apiErrorResponse(403, 'ACCESS_DENIED') })
      .options)).rejects.toMatchObject({ status: 403 });
  });

  it('writes nothing to browser storage', async () => {
    const storage = { setItem: vi.fn(), getItem: vi.fn() };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('sessionStorage', storage);
    vi.stubGlobal('indexedDB', { open: vi.fn() });
    try {
      await lookupGuestOrder('csrf', pair, options({ '/api/guest-orders/lookup': () => new Response(null, { status: 204 }) }).options);
      await loadTrackedOrder(options({ '/api/guest-orders/current': () => Response.json(tracked) }).options);
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.getItem).not.toHaveBeenCalled();
      expect((globalThis.indexedDB as unknown as { open: () => void }).open).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('guest cancel request (Ticket 38 U-F3)', () => {
  const cancelled = { ...tracked, status: 'CANCELLED', cancellation: 'NONE' };

  it('posts an empty JSON object with the CSRF header and credentials, no Authorization, and reads the Cancelled order', async () => {
    const { api, options: client } = options({ '/api/guest-orders/current/cancel': () => Response.json(cancelled) });
    await expect(cancelTrackedOrder('csrf-token', client)).resolves.toEqual({ kind: 'found', order: cancelled });
    const [request] = api.requests;
    expect([request.method, request.credentials, request.headers.get('X-XSRF-TOKEN'), request.headers.get('Authorization'),
      request.headers.get('Content-Type')]).toEqual(['POST', 'include', 'csrf-token', null, 'application/json']);
    expect(await request.clone().text()).toBe('{}');
  });

  it('reads a 401 as noAccess, keeps a 409 and a server failure as bounded errors and refuses an invalid body', async () => {
    const call = (answer: () => Response) => cancelTrackedOrder('csrf',
      options({ '/api/guest-orders/current/cancel': answer }).options);
    await expect(call(() => apiErrorResponse(401, 'AUTHENTICATION_REQUIRED'))).resolves.toEqual({ kind: 'noAccess' });
    await expect(call(() => apiErrorResponse(409, 'STALE_UPDATE'))).rejects.toMatchObject({ code: 'STALE_UPDATE', status: 409 });
    await expect(call(() => apiErrorResponse(500, 'INTERNAL_ERROR'))).rejects.toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
    for (const body of [{ ...cancelled, version: 3 }, { id, ...cancelled }, { ...cancelled, cancellation: 'MAYBE' }, { ...cancelled, cancellation: 'SELF_SERVICE' }]) {
      await expect(call(() => Response.json(body))).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
    }
  });

  it('reads the current order with a cancellation option and no version', async () => {
    expect(Object.keys(tracked)).toContain('cancellation');
    expect(Object.keys(tracked)).not.toContain('version');
    for (const body of [{ ...tracked, version: 0 }, { ...tracked, cancellation: undefined }]) {
      await expect(loadTrackedOrder(options({ '/api/guest-orders/current': () => Response.json(body) }).options))
        .rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
    }
  });
});

describe('guest tracking input shape (U-F2, plan D7)', () => {
  it('normalizes a Tracking Number: trimmed, upper case, Crockford groups only', () => {
    expect(normalizeTrackingNumber(' mw-7k3q-92xd ')).toBe('MW-7K3Q-92XD');
    for (const bad of ['', 'MW-7K3Q-92X', 'MW-7K3Q92XD', 'MW-7K3I-92XD', 'MW-7K3O-92XD', 'MW-7K3U-92XD', 'MW-7K3L-92XD',
      'ＭW-7K3Q-92XD', 'MW-7K3Q-92XD-1']) {
      expect(normalizeTrackingNumber(bad), bad).toBeNull();
    }
  });

  it('accepts a password with or without hyphens in any case, and nothing else', () => {
    for (const good of ['H4F7-PQ2M-X9QZ', 'h4f7pq2mx9qz', ' h4f7-pq2m-x9qz ']) expect(isGuestPasswordInput(good), good).toBe(true);
    for (const bad of ['', 'H4F7-PQ2M-X9Q', 'H4F7-PQ2M-X9QZZ', 'H4F7-PQ2M-X9QI', 'H4F7 PQ2M X9QZ', 'H4F7-PQ2M-X9Qｚ']) {
      expect(isGuestPasswordInput(bad), bad).toBe(false);
    }
  });
});

describe('guest refund request (Ticket 35 U-F1)', () => {
  const paid = { paid: '71.25', refunded: '0.00', canRequestRefund: false, refund: {
    state: 'REQUESTED', amount: null, reason: 'Box arrived damaged', decisionReason: null, requestedAt: '2026-12-14T04:10:00Z',
    earlierRejectionReason: null, refundedOn: null } };
  const answer = { ...tracked, payment: paid };

  it('posts exactly {"reason"} with the CSRF header and credentials, and no Authorization', async () => {
    const { api, options: client } = options({ '/api/guest-orders/current/refund-request': () => Response.json(answer) });
    await expect(requestTrackedRefund('csrf-token', 'Box arrived damaged', client)).resolves.toEqual({ kind: 'found', order: answer });
    const [request] = api.requests;
    expect(request.method).toBe('POST');
    expect(request.credentials).toBe('include');
    expect(request.headers.get('X-XSRF-TOKEN')).toBe('csrf-token');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(request.headers.has('Authorization')).toBe(false);
    await expect(request.text()).resolves.toBe('{"reason":"Box arrived damaged"}');
  });

  it('accepts a valid answer over 16 KiB (the 64 KiB bound, not the default)', async () => {
    const large = fiftyLines(answer);
    expect(JSON.stringify(large).length).toBeGreaterThan(16 * 1024);
    const { options: client } = options({ '/api/guest-orders/current/refund-request': () => Response.json(large) });
    await expect(requestTrackedRefund('csrf', 'x', client)).resolves.toEqual({ kind: 'found', order: large });
  });

  it('reads a 401 as noAccess, and sends nothing again', async () => {
    const { api, options: client } = options({ '/api/guest-orders/current/refund-request': () => apiErrorResponse(401, 'AUTHENTICATION_REQUIRED') });
    await expect(requestTrackedRefund('csrf', 'x', client)).resolves.toEqual({ kind: 'noAccess' });
    expect(api.requests).toHaveLength(1);
  });

  it.each([
    ['a 409', () => apiErrorResponse(409, 'STALE_UPDATE'), { code: 'STALE_UPDATE', status: 409 }],
    ['a 400', () => apiErrorResponse(400, 'INVALID_REQUEST'), { code: 'INVALID_REQUEST', status: 400 }],
    ['a 403', () => apiErrorResponse(403, 'ACCESS_DENIED'), { code: 'ACCESS_DENIED', status: 403 }],
    ['a network failure', () => { throw new TypeError('offline'); }, { code: 'REQUEST_FAILED', status: 0 }],
    ['an answer with another shape', () => Response.json({ ...answer, payment: { ...paid, extra: 1 } }), { code: 'INVALID_RESPONSE', status: 200 }],
    ['an answer without a payment', () => Response.json(tracked_without_payment()), { code: 'INVALID_RESPONSE', status: 200 }],
    ['an inconsistent payment', () => Response.json({ ...answer, payment: { ...paid, canRequestRefund: true } }), { code: 'INVALID_RESPONSE', status: 200 }],
    ['an answer over 64 KiB', () => new Response(`${JSON.stringify(fiftyLines(answer))}${' '.repeat(64 * 1024)}`,
      { status: 200, headers: { 'Content-Type': 'application/json' } }), { code: 'INVALID_RESPONSE', status: 200 }],
  ])('throws the bounded error for %s and never retries', async (_, route, error) => {
    const { api, options: client } = options({ '/api/guest-orders/current/refund-request': route });
    await expect(requestTrackedRefund('csrf', 'x', client)).rejects.toMatchObject(error);
    expect(api.requests).toHaveLength(1);
  });
});

function tracked_without_payment() {
  return Object.fromEntries(Object.entries(tracked).filter(([key]) => key !== 'payment'));
}

/** `body` with 50 long lines: a valid answer over the 16 KiB default read bound and under 64 KiB. */
function fiftyLines<T extends object>(body: T): T {
  const line = { name: 'N'.repeat(160), saleUnit: 'S'.repeat(80), quantity: 99, originalQuantity: 99, unitPrice: '27.00', lineTotal: '2673.00' };
  return { ...body, lines: Array.from({ length: 50 }, () => line) };
}

describe('guest tracking with a Cancellation Request (Ticket 43 U-F4)', () => {
  it('reads REQUESTED on an Out for delivery Order and refuses it on a Placed one', async () => {
    const requested = { ...tracked, status: 'OUT_FOR_DELIVERY', cancellation: 'REQUESTED' };
    await expect(loadTrackedOrder(options({ '/api/guest-orders/current': () => Response.json(requested) }).options))
      .resolves.toEqual({ kind: 'found', order: requested });
    await expect(loadTrackedOrder(options({ '/api/guest-orders/current': () => Response.json({ ...tracked, cancellation: 'REQUESTED' }) }).options))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});
