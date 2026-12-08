import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  checkoutTotal, isUnknownOutcome, loadDeliveryFee, loadGuestCheckoutOptions, openGuestCheckout, placeAccountOrder,
  placeGuestOrder, projectPasswordEmailResult, projectPaymentAttempt, projectPlacedOrder, sendGuestPasswordEmail,
  startAccountPayment, startGuestPayment, type PlacementBody,
} from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { apiErrorResponse, apiRoutes, installFakeLocks, sessionBody, stalledRoute } from './fakeApi';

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
    expect(account({ status: 'CANCELLED' })).toBeUndefined();
    expect(account({ paymentMethod: 'CARD' })).toBeUndefined();
    expect(account({ placedAt: 'yesterday' })).toBeUndefined();
    expect(account({ summary: { ...order.summary, total: '206.3' } })).toBeUndefined();
    expect(account({ summary: { ...order.summary, items: 189 } })).toBeUndefined();
    expect(projectPlacedOrder([], { guest: false, status: 201 })).toBeUndefined();
  });
});

describe('online payment (Ticket 27 U-F1)', () => {
  const gatewayUrl = 'https://sandbox.sslcommerz.example/gwprocess/v4/gw.php?Q=pay&SESSIONKEY=synthetic';
  const opened = { attempt: { state: 'OPEN', amount: '206.25', currency: 'BDT', gatewayUrl }, replayed: false };
  const verifying = { attempt: { state: 'VERIFYING', amount: '206.25', currency: 'BDT' }, replayed: true };
  const start = { trackingNumber: 'MW-7K3Q-92XD', attemptKey: '5d1c2b7a-8e9f-4a0b-b1c2-d3e4f5a6b7c8', expectedAmount: '206.25' };
  afterEach(() => vi.useRealTimers());

  it('sends the chosen method in the placement body and reads an ONLINE Order', async () => {
    const online = { ...order, paymentMethod: 'ONLINE' };
    const session = accountSession(() => Response.json({ order: online, replayed: false }, { status: 201 }));
    const body: PlacementBody = { ...accountBody, paymentMethod: 'ONLINE' };
    await expect(placeAccountOrder(session, body)).resolves.toEqual({ kind: 'placed', order: online, guestPassword: null,
      passwordEmail: false });
    expect(JSON.parse(String(session.calls[0].init.body))).toMatchObject({ paymentMethod: 'ONLINE' });
  });

  it('accepts a replay whose stored status is CONFIRMED and refuses an unknown status or method, or a new Order that is not PLACED', () => {
    expect(projectPlacedOrder({ order: { ...order, status: 'CONFIRMED' }, replayed: true }, { guest: true, status: 200 })?.order.status)
      .toBe('CONFIRMED');
    expect(projectPlacedOrder({ order: { ...order, paymentMethod: 'ONLINE' }, replayed: true }, { guest: false, status: 200 })
      ?.order.paymentMethod).toBe('ONLINE');
    expect(projectPlacedOrder({ order: { ...order, status: 'SHIPPED' }, replayed: true }, { guest: true, status: 200 })).toBeUndefined();
    expect(projectPlacedOrder({ order: { ...order, paymentMethod: 'online' }, replayed: true }, { guest: true, status: 200 }))
      .toBeUndefined();
    expect(projectPlacedOrder({ order: { ...order, status: 'CONFIRMED' }, replayed: false }, { guest: false, status: 201 }))
      .toBeUndefined();
  });

  it('accepts an OPEN 201 and a VERIFYING 200 replay', () => {
    expect(projectPaymentAttempt(opened, 201)).toEqual(opened);
    expect(projectPaymentAttempt(verifying, 200)).toEqual(verifying);
    expect(projectPaymentAttempt({ ...opened, attempt: { ...opened.attempt, gatewayUrl: 'http://127.0.0.1:3119/gateway/x' } }, 201))
      .not.toBeUndefined();
  });

  it.each([
    ['an extra key', { ...opened, reference: 'MWP0' }, 201],
    ['an extra attempt key', { ...opened, attempt: { ...opened.attempt, sessionKey: 'x' } }, 201],
    ['a URL on VERIFYING', { ...verifying, attempt: { ...verifying.attempt, gatewayUrl } }, 200],
    ['no URL on OPEN', { ...opened, attempt: { state: 'OPEN', amount: '206.25', currency: 'BDT' } }, 201],
    ['a relative URL', { ...opened, attempt: { ...opened.attempt, gatewayUrl: '/gateway/x' } }, 201],
    ['a javascript: URL', { ...opened, attempt: { ...opened.attempt, gatewayUrl: 'javascript:alert(1)' } }, 201],
    ['an over-long URL', { ...opened, attempt: { ...opened.attempt, gatewayUrl: `https://a.example/${'x'.repeat(1010)}` } }, 201],
    ['another currency', { ...opened, attempt: { ...opened.attempt, currency: 'USD' } }, 201],
    ['bad money', { ...opened, attempt: { ...opened.attempt, amount: '206.3' } }, 201],
    ['an unknown state', { ...verifying, attempt: { ...verifying.attempt, state: 'UNKNOWN' } }, 200],
    ['a mismatched replay flag', opened, 200],
    ['another status', opened, 202],
  ])('refuses an initiation answer with %s', (_, body, status) => {
    expect(projectPaymentAttempt(body, status)).toBeUndefined();
  });

  it('posts the guest initiation body exactly, with CSRF and the cookie', async () => {
    const api = apiRoutes({ '/api/checkout/guest-orders/payment-attempts': () => Response.json(opened, { status: 201 }) });
    await expect(startGuestPayment('csrf-1', start, { baseUrl, fetch: api.fetch })).resolves.toEqual(opened);
    const [request] = api.requests;
    expect(request.method).toBe('POST');
    expect(request.credentials).toBe('include');
    expect(request.headers.get('X-XSRF-TOKEN')).toBe('csrf-1');
    expect(await request.text()).toBe(JSON.stringify(start));
  });

  it('keeps only the code and status of a refusal and reads a malformed answer as invalid', async () => {
    const refused = accountSession(() => apiErrorResponse(409, 'PAYMENT_IN_PROGRESS'));
    await expect(startAccountPayment(refused, start)).rejects.toMatchObject({ code: 'PAYMENT_IN_PROGRESS', status: 409 });
    const malformed = accountSession(() => Response.json({ ...opened, replayed: true }, { status: 201 }));
    await expect(startAccountPayment(malformed, start)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 201 });
  });

  it('waits up to 30 s for an account initiation through the session, not the 10 s default', async () => {
    const locks = installFakeLocks();
    try {
      const api = apiRoutes({
        '/api/auth/login': () => Response.json(sessionBody('access')),
        '/api/user/me/orders/payment-attempts': stalledRoute,
      });
      const session = createSessionClient({ fetch: api.fetch });
      await session.signIn('sana', 'password');
      vi.useFakeTimers();
      const settled = vi.fn();
      const operation = startAccountPayment(session, start);
      operation.then(settled, settled);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(20_000);
      await expect(operation).rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
      expect(api.requests.at(-1)?.headers.get('Authorization')).toBe('Bearer access');
    } finally {
      locks.restore();
    }
  });

  it('waits up to 30 s for a guest initiation', async () => {
    vi.useFakeTimers();
    const api = apiRoutes({ '/api/checkout/guest-orders/payment-attempts': stalledRoute });
    const settled = vi.fn();
    const operation = startGuestPayment('csrf', start, { baseUrl, fetch: api.fetch });
    operation.then(settled, settled);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(operation).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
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
