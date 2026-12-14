import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  checkoutTotal, isUnknownOutcome, loadDeliveryFee, loadGuestCheckoutOptions, openGuestCheckout, placeAccountOrder,
  placeGuestOrder, projectPasswordEmailResult, projectPlacedOrder, sendGuestPasswordEmail, type PlacementBody,
} from '../src/lib/checkout';
import { apiErrorResponse, apiRoutes } from './fakeApi';

const baseUrl = 'https://api.example.test';
const placementId = '5f0c3b7a-8d21-4e6f-9a10-2b3c4d5e6f70';
const order = {
  trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', paymentMethod: 'COD', placedAt: '2026-12-06T09:15:30.123456Z',
  summary: { items: '189.00', saving: '6.00', deliveryFee: '17.25', total: '206.25' },
};
const guestBody: PlacementBody = {
  placementId, paymentMethod: 'COD', lines: [{ productId: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01', quantity: 2 }],
  expectedTotal: '206.25', address: { recipientName: 'Sana', mobile: '01700000000', addressLine: 'House 1', city: 'Dhaka' },
};
const accountBody: PlacementBody = {
  placementId, paymentMethod: 'COD', lines: guestBody.lines, expectedTotal: '206.25',
  savedAddressId: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
};

function accountSession(response: () => Response) {
  const calls: { path: string; init: RequestInit }[] = [];
  return {
    calls,
    authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) => {
      calls.push({ path, init });
      return read(response());
    },
  };
}

describe('checkout requests (U-F1)', () => {
  it('reads the Delivery Fee anonymously', async () => {
    const api = apiRoutes({ '/api/checkout/delivery-fee': () => Response.json({ deliveryFee: '17.25' }) });
    await expect(loadDeliveryFee(undefined, { baseUrl, fetch: api.fetch })).resolves.toBe('17.25');
    expect(api.requests[0].method).toBe('GET');
    expect(api.requests[0].credentials).toBe('omit');
    expect(api.requests[0].headers.get('Authorization')).toBeNull();
  });

  it('rejects a malformed Delivery Fee as an invalid response', async () => {
    const api = apiRoutes({ '/api/checkout/delivery-fee': () => Response.json({ deliveryFee: 17.25 }) });
    await expect(loadDeliveryFee(undefined, { baseUrl, fetch: api.fetch })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('opens guest checkout with the CSRF token and the cookie, expecting 204', async () => {
    const api = apiRoutes({ '/api/checkout/guest-binding': () => new Response(null, { status: 204 }) });
    await openGuestCheckout('csrf-1', { baseUrl, fetch: api.fetch });
    const [request] = api.requests;
    expect(request.method).toBe('POST');
    expect(request.headers.get('X-XSRF-TOKEN')).toBe('csrf-1');
    expect(request.credentials).toBe('include');
  });

  it('posts the guest placement body exactly, with CSRF and the cookie', async () => {
    const api = apiRoutes({ '/api/checkout/guest-orders': () => Response.json({ order, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: false }, { status: 201 }) });
    const result = await placeGuestOrder('csrf-1', guestBody, { baseUrl, fetch: api.fetch });
    const [request] = api.requests;
    expect(request.method).toBe('POST');
    expect(request.credentials).toBe('include');
    expect(request.headers.get('X-XSRF-TOKEN')).toBe('csrf-1');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    const sent = await request.text();
    expect(sent).toBe(JSON.stringify(guestBody));
    expect(sent).not.toMatch(/"price"|"name"|discount|saleUnit|seen/i);
    expect(result).toEqual({ kind: 'placed', order, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: false });
  });

  it('adds the optional checkout email as a top-level key and reads passwordEmail beside the password (Ticket 32)', async () => {
    const api = apiRoutes({ '/api/checkout/guest-orders': () => Response.json({ order, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: true }, { status: 201 }) });
    const withEmail = { ...guestBody, email: 'sana@example.test' };
    const result = await placeGuestOrder('csrf-1', withEmail, { baseUrl, fetch: api.fetch });
    expect(JSON.parse(await api.requests[0].text())).toEqual(withEmail);
    expect(result).toEqual({ kind: 'placed', order, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: true });
  });

  it('places an account Order through the Bearer request only, without CSRF or a guest fallback on 401', async () => {
    const session = accountSession(() => Response.json({ order, replayed: false }, { status: 201 }));
    await expect(placeAccountOrder(session, accountBody)).resolves.toEqual({ kind: 'placed', order, guestPassword: null, passwordEmail: false });
    expect(session.calls).toHaveLength(1);
    expect(session.calls[0].path).toBe('/api/user/me/orders');
    expect(session.calls[0].init.method).toBe('POST');
    expect(session.calls[0].init.body).toBe(JSON.stringify(accountBody));
    expect(new Headers(session.calls[0].init.headers).get('X-XSRF-TOKEN')).toBeNull();
    expect(session.calls[0].init.credentials).toBeUndefined();

    const global = vi.spyOn(globalThis, 'fetch');
    const expired = { authenticatedFetch: vi.fn().mockRejectedValue(new ApiError('AUTHENTICATION_REQUIRED', 401)) };
    await expect(placeAccountOrder(expired, accountBody)).rejects.toMatchObject({ status: 401 });
    expect(global).not.toHaveBeenCalled();
    global.mockRestore();
  });

  it('reads a replay (200) without a password', async () => {
    const session = accountSession(() => Response.json({ order, replayed: true }));
    await expect(placeAccountOrder(session, accountBody)).resolves.toEqual({ kind: 'replayed', order });
  });

  it('returns a conflict with its Tracking Number and rejects a malformed one as invalid', async () => {
    let body: unknown = { code: 'PLACEMENT_CONFLICT', message: 'Synthetic', requestId: 'r', trackingNumber: 'MW-7K3Q-92XD' };
    const api = apiRoutes({ '/api/checkout/guest-orders': () => Response.json(body, { status: 409 }) });
    await expect(placeGuestOrder('csrf', guestBody, { baseUrl, fetch: api.fetch }))
      .resolves.toEqual({ kind: 'conflict', trackingNumber: 'MW-7K3Q-92XD' });
    for (const trackingNumber of [undefined, 'mw-7k3q-92xd', 'MW-7K3Q-92XI']) {
      body = { code: 'PLACEMENT_CONFLICT', message: 'Synthetic', requestId: 'r', trackingNumber };
      const reason = await placeGuestOrder('csrf', guestBody, { baseUrl, fetch: api.fetch }).catch((error: unknown) => error);
      expect(reason).toMatchObject({ code: 'INVALID_RESPONSE', status: 409 });
      expect(isUnknownOutcome(reason)).toBe(true);
    }
  });

  it('keeps only the code and status of other refusals', async () => {
    const session = accountSession(() => apiErrorResponse(409, 'CHECKOUT_CHANGED'));
    const reason = await placeAccountOrder(session, accountBody).catch((error: unknown) => error);
    expect(reason).toBeInstanceOf(ApiError);
    expect(reason).toMatchObject({ code: 'CHECKOUT_CHANGED', status: 409 });
    expect(isUnknownOutcome(reason)).toBe(false);
    const bad = accountSession(() => apiErrorResponse(400, 'VALIDATION_FAILED'));
    await expect(placeAccountOrder(bad, accountBody)).rejects.toMatchObject({ status: 400 });
  });

  it('treats network errors, 5xx and unreadable answers as an unknown outcome', () => {
    expect(isUnknownOutcome(new TypeError('Failed to fetch'))).toBe(true);
    expect(isUnknownOutcome(new ApiError('NETWORK_ERROR', 0))).toBe(true);
    expect(isUnknownOutcome(new ApiError('INTERNAL_ERROR', 503))).toBe(true);
    expect(isUnknownOutcome(new ApiError('INVALID_RESPONSE', 201))).toBe(true);
    expect(isUnknownOutcome(new ApiError('FORBIDDEN', 403))).toBe(false);
  });
});

describe('projectPlacedOrder (U-F2)', () => {
  const guestNew = { order, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: true };

  it('accepts a guest 201 with a password and an account 201 or replay without one', () => {
    expect(projectPlacedOrder(guestNew, { guest: true, status: 201 })?.guestPassword).toBe('ABCD-EFGH-JKMN');
    expect(projectPlacedOrder({ order, replayed: false }, { guest: false, status: 201 })?.guestPassword).toBeNull();
    expect(projectPlacedOrder({ order, replayed: true }, { guest: true, status: 200 })?.order).toEqual(order);
  });

  it('rejects a password on a replay or an account answer, and a missing one on a guest 201', () => {
    expect(projectPlacedOrder({ ...guestNew, replayed: true }, { guest: true, status: 200 })).toBeUndefined();
    expect(projectPlacedOrder(guestNew, { guest: false, status: 201 })).toBeUndefined();
    expect(projectPlacedOrder({ order, replayed: false }, { guest: true, status: 201 })).toBeUndefined();
    expect(projectPlacedOrder({ ...guestNew, guestPassword: 'abcd-efgh-jkmn' }, { guest: true, status: 201 })).toBeUndefined();
  });

  it('requires a boolean passwordEmail exactly beside the guest password (Ticket 32 D5b)', () => {
    expect(projectPlacedOrder(guestNew, { guest: true, status: 201 })?.passwordEmail).toBe(true);
    expect(projectPlacedOrder({ ...guestNew, passwordEmail: false }, { guest: true, status: 201 })?.passwordEmail).toBe(false);
    expect(projectPlacedOrder({ order, replayed: false }, { guest: false, status: 201 })?.passwordEmail).toBe(false);
    const withoutFlag: Record<string, unknown> = { ...guestNew };
    delete withoutFlag.passwordEmail;
    expect(projectPlacedOrder(withoutFlag, { guest: true, status: 201 })).toBeUndefined();
    expect(projectPlacedOrder({ ...guestNew, passwordEmail: 'true' }, { guest: true, status: 201 })).toBeUndefined();
    expect(projectPlacedOrder({ order, replayed: true, passwordEmail: false }, { guest: true, status: 200 })).toBeUndefined();
    expect(projectPlacedOrder({ order, replayed: false, passwordEmail: false }, { guest: false, status: 201 })).toBeUndefined();
  });

  it('rejects a mismatched replay flag, a bad Tracking Number, status, method, time or money', () => {
    const account = (patch: Record<string, unknown>, replayed = false) =>
      projectPlacedOrder({ order: { ...order, ...patch }, replayed }, { guest: false, status: 201 });
    expect(account({}, true)).toBeUndefined();
    expect(account({ trackingNumber: 'MW-7K3Q-92X' })).toBeUndefined();
    expect(account({ trackingNumber: 'MW-7K3Q-92XO' })).toBeUndefined();
    expect(account({ status: 'SHIPPED' })).toBeUndefined();
    expect(account({ status: 'CANCELLED' })?.order.status).toBe('CANCELLED');
    expect(account({ paymentMethod: 'CARD' })).toBeUndefined();
    expect(account({ placedAt: 'yesterday' })).toBeUndefined();
    expect(account({ summary: { ...order.summary, total: '206.3' } })).toBeUndefined();
    expect(account({ summary: { ...order.summary, items: 189 } })).toBeUndefined();
    expect(projectPlacedOrder([], { guest: false, status: 201 })).toBeUndefined();
  });
});

describe('checkoutTotal (U-F3)', () => {
  it('adds money exactly in paisa', () => {
    expect(checkoutTotal('0.10', '0.20')).toBe('0.30');
    expect(checkoutTotal('0.00', '0.00')).toBe('0.00');
    expect(checkoutTotal('0.05', '0.05')).toBe('0.10');
    expect(checkoutTotal('2222.22', '17.25')).toBe('2239.47');
    expect(checkoutTotal('99999999999.99', '99999999999.99')).toBe('199999999999.98');
  });

  it('refuses a value that is not a 2-decimal money string', () => {
    expect(() => checkoutTotal('1.5', '0.00')).toThrow();
    expect(() => checkoutTotal('-1.00', '0.00')).toThrow();
  });
});

describe('guest password email requests (Ticket 32)', () => {
  const commandId = '0b7d4c1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e';
  const command = { commandId, trackingNumber: 'MW-7K3Q-92XD', password: 'ABCD-EFGH-JKMN' };

  it('reads the checkout options anonymously and refuses anything but a boolean', async () => {
    let body: unknown = { passwordEmail: true };
    const api = apiRoutes({ '/api/checkout/options': () => Response.json(body) });
    await expect(loadGuestCheckoutOptions(undefined, { baseUrl, fetch: api.fetch })).resolves.toEqual({ passwordEmail: true });
    expect([api.requests[0].method, api.requests[0].credentials]).toEqual(['GET', 'omit']);
    for (const bad of [{ passwordEmail: 'true' }, {}, [], null]) {
      body = bad;
      await expect(loadGuestCheckoutOptions(undefined, { baseUrl, fetch: api.fetch })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    }
  });

  it('posts exactly the three keys with CSRF and the cookie, and reads the outcome', async () => {
    const api = apiRoutes({
      '/api/checkout/guest-orders/password-email': () => Response.json({ commandId: commandId.toUpperCase(), outcome: 'SENT', replayed: false }),
    });
    const result = await sendGuestPasswordEmail('csrf-1', { ...command, email: 'other@example.test' } as typeof command,
      { baseUrl, fetch: api.fetch });
    const [request] = api.requests;
    expect([request.method, request.credentials, request.headers.get('X-XSRF-TOKEN'), request.headers.get('Content-Type')])
      .toEqual(['POST', 'include', 'csrf-1', 'application/json']);
    expect(await request.text()).toBe(JSON.stringify(command));
    expect(result).toEqual({ commandId: commandId.toUpperCase(), outcome: 'SENT', replayed: false });
  });

  it('keeps only the code and status of a refusal', async () => {
    const api = apiRoutes({ '/api/checkout/guest-orders/password-email': () => apiErrorResponse(409, 'PASSWORD_EMAIL_UNAVAILABLE') });
    const reason = await sendGuestPasswordEmail('csrf', command, { baseUrl, fetch: api.fetch }).catch((error: unknown) => error);
    expect(reason).toMatchObject({ code: 'PASSWORD_EMAIL_UNAVAILABLE', status: 409 });
    expect(isUnknownOutcome(reason)).toBe(false);
  });

  it('projects the send answer strictly', () => {
    const answer = { commandId, outcome: 'UNKNOWN', replayed: true };
    expect(projectPasswordEmailResult(answer, commandId)).toEqual(answer);
    expect(projectPasswordEmailResult({ ...answer, outcome: 'SENDING' }, commandId)).toBeUndefined();
    expect(projectPasswordEmailResult({ ...answer, email: 'a@example.test' }, commandId)).toBeUndefined();
    expect(projectPasswordEmailResult({ ...answer, replayed: 'no' }, commandId)).toBeUndefined();
    expect(projectPasswordEmailResult({ outcome: 'SENT', replayed: false }, commandId)).toBeUndefined();
    expect(projectPasswordEmailResult(answer, '1b7d4c1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e')).toBeUndefined();
    expect(projectPasswordEmailResult([], commandId)).toBeUndefined();
  });
});

describe('Placement summary (Ticket 39 D18)', () => {
  it('keeps the four money keys: a placement answer never carries originalTotal into the summary', () => {
    const answer = { order: { ...order, summary: { ...order.summary, originalTotal: '206.25' } }, replayed: false };
    expect(projectPlacedOrder(answer, { guest: false, status: 201 })?.order.summary).toEqual(order.summary);
  });
});
