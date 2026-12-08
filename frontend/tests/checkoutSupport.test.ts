import { execFileSync } from 'node:child_process';
import type { APIRequest, APIRequestContext, Request } from '@playwright/test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  amountAfter, checkoutCopy, checkoutRouteOf, checkoutRoutes, checkoutTotal, containmentPattern, csrfToken, expectPlacementBody,
  guestPasswordPattern, illustrativeDeliveryFee, isDeliveryFeeRequest, isGuestBindingRequest, isInitiationRequest,
  isPlacementRequest, moneyPlus, openGuestPlacement, orderIdOf, orderScopeSql, parseStoredPlacement, placeGuestOrderInContext,
  placeGuestOrderThroughApi, recordCheckout, secretForms, syntheticRecipient, trackingNumberPattern,
} from './browser/checkoutSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

// The Ticket 25 browser specs trust these helpers to tell a placed Order from a leak: a pattern that accepted the
// wrong alphabet, a scan that missed a lower-cased password or a body check that allowed a replayed password would
// let a real defect pass.

const placedOrder = {
  trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', paymentMethod: 'COD', placedAt: '2026-12-06T09:15:30.123456Z',
  summary: { items: '189.00', saving: '6.00', deliveryFee: '17.25', total: '206.25' },
};

function fakeRequest(method: string, url: string): Request {
  return { method: () => method, url: () => url } as unknown as Request;
}

describe('Ticket 25 checkout helpers', () => {
  const previousSchema = process.env[testSchemaVariable];
  afterEach(() => {
    if (previousSchema === undefined) delete process.env[testSchemaVariable];
    else process.env[testSchemaVariable] = previousSchema;
  });

  it('re-exports the illustrative Delivery Fee from testApi', () => {
    expect(illustrativeDeliveryFee).toBe('17.25');
  });

  it('accepts only Crockford Base32 Tracking Numbers and guest passwords of the fixed shape', () => {
    expect(trackingNumberPattern.test('MW-7K3Q-92XD')).toBe(true);
    for (const value of ['MW-7K3Q-92XI', 'MW-7K3Q-92XL', 'MW-7K3Q-92XO', 'MW-7K3Q-92XU', 'mw-7k3q-92xd', 'MW-7K3Q92XD', 'MW-7K3Q-92XDD']) {
      expect(trackingNumberPattern.test(value), value).toBe(false);
    }
    expect(guestPasswordPattern.test('H4F7-PQ2M-X9QZ')).toBe(true);
    for (const value of ['H4F7-PQ2M-X9', 'H4F7PQ2MX9QZ', 'h4f7-pq2m-x9qz', 'H4F7-PQ2M-X9QU']) {
      expect(guestPasswordPattern.test(value), value).toBe(false);
    }
  });

  it('lists every form a password could leak in, without duplicates', () => {
    expect(secretForms('H4F7-PQ2M-X9QZ')).toEqual(['H4F7-PQ2M-X9QZ', 'H4F7PQ2MX9QZ', 'h4f7-pq2m-x9qz', 'h4f7pq2mx9qz']);
    expect(secretForms('ABCD')).toEqual(['ABCD', 'abcd']);
  });

  it('adds money exactly in paisa and refuses non-canonical amounts', () => {
    expect(moneyPlus('189.00', '17.25')).toBe('206.25');
    expect(moneyPlus('0.10', '0.20')).toBe('0.30');
    expect(moneyPlus('0.00', '0.05')).toBe('0.05');
    expect(checkoutTotal('9999999.99')).toBe('10000017.24');
    expect(() => moneyPlus('1.5', '1.00')).toThrow('canonical money');
  });

  it('accepts a guest 201 with a password and a replay without one', () => {
    const created = expectPlacementBody({ order: placedOrder, replayed: false, guestPassword: 'H4F7-PQ2M-X9QZ', passwordEmail: false },
      { status: 201, guest: true });
    expect(created.order.trackingNumber).toBe('MW-7K3Q-92XD');
    expect(expectPlacementBody({ order: placedOrder, replayed: true }, { status: 200, guest: true }).replayed).toBe(true);
    expect(expectPlacementBody({ order: placedOrder, replayed: false }, { status: 201, guest: false }).replayed).toBe(false);
  });

  it('refuses a password on a replay or an account answer, a wrong fee, a wrong total and an extra key', () => {
    expect(() => expectPlacementBody({ order: placedOrder, replayed: true, guestPassword: 'H4F7-PQ2M-X9QZ' },
      { status: 200, guest: true })).toThrow();
    expect(() => expectPlacementBody({ order: placedOrder, replayed: false, guestPassword: 'H4F7-PQ2M-X9QZ' },
      { status: 201, guest: false })).toThrow();
    expect(() => expectPlacementBody({ order: placedOrder, replayed: false }, { status: 201, guest: true })).toThrow();
    expect(() => expectPlacementBody({ order: placedOrder, replayed: false, passwordEmail: false }, { status: 201, guest: true }))
      .toThrow();
    expect(() => expectPlacementBody({ order: { ...placedOrder, summary: { ...placedOrder.summary, deliveryFee: '60.00', total: '249.00' } },
      replayed: false }, { status: 201, guest: false })).toThrow();
    expect(() => expectPlacementBody({ order: { ...placedOrder, summary: { ...placedOrder.summary, total: '206.26' } },
      replayed: false }, { status: 201, guest: false })).toThrow();
    expect(() => expectPlacementBody({ order: { ...placedOrder, recipientName: 'x' }, replayed: false },
      { status: 201, guest: false })).toThrow();
  });

  it('requires the Ticket 32 boolean passwordEmail beside the password, and only there', () => {
    const guest = { order: placedOrder, replayed: false, guestPassword: 'H4F7-PQ2M-X9QZ' };
    expect(expectPlacementBody({ ...guest, passwordEmail: true }, { status: 201, guest: true, passwordEmail: true }).passwordEmail)
      .toBe(true);
    expect(() => expectPlacementBody(guest, { status: 201, guest: true }), 'a guest 201 without it').toThrow();
    expect(() => expectPlacementBody({ ...guest, passwordEmail: 'true' }, { status: 201, guest: true }), 'a string').toThrow();
    expect(() => expectPlacementBody({ ...guest, passwordEmail: false }, { status: 201, guest: true, passwordEmail: true }),
      'another value than expected').toThrow();
    expect(() => expectPlacementBody({ order: placedOrder, replayed: true, passwordEmail: true }, { status: 200, guest: true }),
      'on a replay').toThrow();
    expect(() => expectPlacementBody({ order: placedOrder, replayed: false, passwordEmail: false }, { status: 201, guest: false }),
      'on an account answer').toThrow();
  });

  it('parses the stored placement exactly as stored and never echoes a malformed value', () => {
    expect(parseStoredPlacement(null)).toBeNull();
    const stored = { v: 1, placementId: '6f1c2d1e-5b8a-4c51-9a55-0d3e7f2c9b10', mode: 'guest' };
    expect(parseStoredPlacement(JSON.stringify(stored))).toEqual(stored);
    expect(() => parseStoredPlacement('{secret')).toThrow('mediwish.checkout does not hold JSON');
    try { parseStoredPlacement('{secret'); } catch (error) { expect(String(error)).not.toContain('secret'); }
  });

  it('builds escaped ILIKE patterns only for token-like values', () => {
    expect(containmentPattern('H4F7-PQ2M-X9QZ')).toBe('%H4F7-PQ2M-X9QZ%');
    expect(containmentPattern('a_b.c')).toBe('%a\\_b.c%');
    expect(containmentPattern('guest.ab12@example.test'), 'a synthetic checkout email (Ticket 32)').toBe('%guest.ab12@example.test%');
    for (const value of ['abc', "x'; DROP TABLE orders; --", 'a%b', 'a b']) {
      expect(() => containmentPattern(value), value).toThrow('token-like');
    }
  });

  it('checks every Order scope value before it reaches SQL', () => {
    const schema = 'mw_browser_0123456789ab';
    expect(orderScopeSql(schema, { placementIds: ['6f1c2d1e-5b8a-4c51-9a55-0d3e7f2c9b10'] }))
      .toBe("o.placement_id IN ('6f1c2d1e-5b8a-4c51-9a55-0d3e7f2c9b10')");
    expect(orderScopeSql(schema, { trackingNumbers: ['MW-7K3Q-92XD'] })).toBe("o.tracking_number IN ('MW-7K3Q-92XD')");
    expect(() => orderScopeSql(schema, { placementIds: ["x' OR '1'='1"] })).toThrow('UUID placement ids');
    expect(() => orderScopeSql(schema, { placementIds: [] })).toThrow('UUID placement ids');
    expect(() => orderScopeSql(schema, { trackingNumbers: ['MW-0000-000I'] })).toThrow('Tracking Numbers');
    process.env[testSchemaVariable] = schema;
    expect(orderScopeSql(schema, { customer: 'synthetic.user' }))
      .toBe(`o.customer_user_id = (SELECT id FROM ${schema}.users WHERE username = 'synthetic.user')`);
    expect(() => orderScopeSql(schema, { customer: "x' OR '1'='1" })).toThrow('synthetic usernames');
  });

  it('matches the checkout requests by method and exact path on the API origin', () => {
    expect(checkoutRouteOf(`${apiUrl}${checkoutRoutes.guestOrders}`)).toBe(checkoutRoutes.guestOrders);
    expect(checkoutRouteOf(`${apiUrl}/api/checkout/guest-orders/x`)).toBeNull();
    expect(checkoutRouteOf(`http://example.test${checkoutRoutes.guestOrders}`)).toBeNull();
    expect(isPlacementRequest(fakeRequest('POST', `${apiUrl}${checkoutRoutes.guestOrders}`))).toBe(true);
    expect(isPlacementRequest(fakeRequest('POST', `${apiUrl}${checkoutRoutes.accountOrders}`))).toBe(true);
    expect(isPlacementRequest(fakeRequest('OPTIONS', `${apiUrl}${checkoutRoutes.accountOrders}`))).toBe(false);
    expect(isPlacementRequest(fakeRequest('POST', `${apiUrl}${checkoutRoutes.guestBinding}`))).toBe(false);
    expect(isGuestBindingRequest(fakeRequest('POST', `${apiUrl}${checkoutRoutes.guestBinding}`))).toBe(true);
    expect(isDeliveryFeeRequest(fakeRequest('GET', `${apiUrl}${checkoutRoutes.deliveryFee}`))).toBe(true);
    expect(isDeliveryFeeRequest(fakeRequest('GET', `${apiUrl}/api/user/me/cart`))).toBe(false);
  });

  it('reads Summary amounts after their label', () => {
    const text = '3 items ৳1,447.00 You save ৳233.00 Delivery ৳17.25 Total ৳1,464.25';
    expect(amountAfter(text, /\b\d+ items?\b/)).toBe('1447.00');
    expect(amountAfter(text, /Delivery/)).toBe('17.25');
    expect(amountAfter(text, /Total/)).toBe('1464.25');
    expect(amountAfter('Delivery Loading…', /Delivery/)).toBeNull();
  });

  it('fills the copy templates of plan §7.2–7.3', () => {
    expect(checkoutCopy.changed('৳206.25')).toBe('Prices or availability changed. New total ৳206.25. Review and place your order again.');
    expect(checkoutCopy.payOnDelivery('৳206.25')).toBe('Pay ৳206.25 in cash on delivery.');
    expect(checkoutCopy.alreadyPlaced('MW-7K3Q-92XD')).toBe('Your order MW-7K3Q-92XD was already placed.');
    expect(checkoutCopy.changeNotice({ perWeek: 5, perMonth: 10, remainingThisWeek: 4, remainingThisMonth: 9 })).toBe(
      'Adding or editing uses one change: 5 per week (Mon–Sun) and 10 per calendar month, Dhaka time. Removing is free.'
      + ' Left: 4 this week, 9 this month.');
  });
});

describe('Ticket 33 checkout helpers', () => {
  const schema = 'mw_browser_0123456789ab';
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  it('reads an Order id only for a Tracking Number, before any SQL, and lower-cases it', () => {
    vi.stubEnv(testSchemaVariable, schema);
    for (const value of ["MW-7K3Q-92XD' OR '1'='1", 'MW-7K3Q-92XI', '']) {
      expect(() => orderIdOf(value)).toThrow('orderIdOf accepts only a Tracking Number');
    }
    expect(execFileSync).not.toHaveBeenCalled();
    vi.mocked(execFileSync).mockReturnValueOnce('9F6B2D1E-8A4C-4B7E-9D2F-0A1B2C3D4E5F').mockReturnValueOnce('');
    expect(orderIdOf('MW-7K3Q-92XD')).toBe('9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f');
    expect((vi.mocked(execFileSync).mock.calls[0][2] as { input: string }).input)
      .toBe(`SELECT id FROM ${schema}.orders WHERE tracking_number = 'MW-7K3Q-92XD';`);
    expect(() => orderIdOf('MW-7K3Q-92XD')).toThrow('orderIdOf found no Order');
  });

  it('refuses to read an Order id without the schema of the run', () => {
    vi.stubEnv(testSchemaVariable, '');
    expect(() => orderIdOf('MW-7K3Q-92XD')).toThrow('orderIdOf needs the schema');
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('places a guest Order on its own context and disposes it even when a step fails', async () => {
    const post = vi.fn();
    const dispose = vi.fn(async () => undefined);
    const http = {
      get: vi.fn(async () => ({ status: () => 503, json: async () => ({}) })), post, dispose,
    };
    const newContext = vi.fn(async () => http);
    await expect(placeGuestOrderThroughApi({ request: { newContext } as unknown as APIRequest },
      [{ productId: '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f', quantity: 1 }],
      { recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'House 1', city: 'Dhaka' })).rejects.toThrow();
    expect(newContext).toHaveBeenCalledWith({ baseURL: apiUrl });
    expect(http.get).toHaveBeenCalledWith(`${apiUrl}/api/auth/csrf`);
    expect(post, 'nothing is posted after a failed step').not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe('Ticket 30 checkout helpers', () => {
  const answer = (status: number, body: unknown = null, headers: Record<string, string> = {}) => ({
    status: () => status, url: () => `${apiUrl}/x`, json: async () => body, text: async () => JSON.stringify(body ?? ''),
    headers: () => ({ 'cache-control': 'no-store', 'x-request-id': 'request-1', 'content-type': 'application/json', ...headers }),
  });

  it('reads the CSRF token of the context and fails on any other status than 200', async () => {
    const get = vi.fn(async () => answer(200, { csrfToken: 'synthetic-token' }));
    expect(await csrfToken({ get } as unknown as APIRequestContext)).toBe('synthetic-token');
    expect(get).toHaveBeenCalledWith(`${apiUrl}/api/auth/csrf`);
    const refused = vi.fn(async () => answer(403, { code: 'ACCESS_DENIED' }));
    await expect(csrfToken({ get: refused } as unknown as APIRequestContext)).rejects.toThrow();
  });

  it('returns the placement\'s placedAt with the Tracking Number and password, posting with one CSRF token', async () => {
    const quote = { lines: [], summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 },
      pricedOn: '2026-12-08' };
    const http = {
      get: vi.fn(async () => answer(200, { csrfToken: 'synthetic-token' })),
      fetch: vi.fn(async () => answer(200, quote)),
      post: vi.fn()
        .mockResolvedValueOnce(answer(204))
        .mockResolvedValueOnce(answer(201, { order: placedOrder, replayed: false, guestPassword: 'H4F7-PQ2M-X9QZ', passwordEmail: false })),
      dispose: vi.fn(async () => undefined),
    };
    const placed = await placeGuestOrderThroughApi({ request: { newContext: async () => http } as unknown as APIRequest }, [],
      { recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'House 1', city: 'Dhaka' });
    expect(placed).toEqual({ trackingNumber: 'MW-7K3Q-92XD', password: 'H4F7-PQ2M-X9QZ', placedAt: placedOrder.placedAt });
    const headers = http.post.mock.calls.map((call) => (call[1] as { headers: Record<string, string> }).headers['X-XSRF-TOKEN']);
    expect(headers).toEqual(['synthetic-token', 'synthetic-token']);
    expect(http.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('Ticket 27 and Ticket 32 checkout helpers', () => {
  const answer = (status: number, body: unknown = null) => ({
    status: () => status, url: () => `${apiUrl}/x`, json: async () => body, text: async () => JSON.stringify(body ?? ''),
    headers: () => ({ 'cache-control': 'no-store', 'x-request-id': 'request-1', 'content-type': 'application/json' }),
  });
  const quote = { lines: [], summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 },
    pricedOn: '2026-12-09' };
  const recipient = { recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'House 1', city: 'Dhaka' };
  const onlineOrder = { ...placedOrder, paymentMethod: 'ONLINE' };
  const placementBody = (post: ReturnType<typeof vi.fn>) =>
    JSON.parse((post.mock.calls[1][1] as { data: string }).data) as Record<string, unknown>;
  const fakeContext = (order: object = placedOrder) => ({
    get: vi.fn(async () => answer(200, { csrfToken: 'synthetic-token' })),
    fetch: vi.fn(async () => answer(200, quote)),
    post: vi.fn()
      .mockResolvedValueOnce(answer(204))
      .mockResolvedValueOnce(answer(201, { order, replayed: false, guestPassword: 'H4F7-PQ2M-X9QZ', passwordEmail: true })),
    dispose: vi.fn(async () => undefined),
  });

  it('builds a synthetic recipient without an email unless one is given', () => {
    expect('email' in syntheticRecipient()).toBe(false);
    expect(syntheticRecipient({ email: 'guest.ab12@example.test' }).email).toBe('guest.ab12@example.test');
  });

  it('sends the optional email as a top-level key and never inside the address', async () => {
    const http = fakeContext();
    await placeGuestOrderThroughApi({ request: { newContext: async () => http } as unknown as APIRequest }, [],
      { ...recipient, email: 'in.address@example.test' } as typeof recipient, 'COD', 'guest.ab12@example.test');
    const body = placementBody(http.post);
    expect(body.email).toBe('guest.ab12@example.test');
    expect(body.address).toEqual(recipient);
    expect(http.dispose).toHaveBeenCalledTimes(1);
  });

  it('sends no email key when none is given, and places in a caller-held context without disposing it', async () => {
    const http = fakeContext();
    const placed = await placeGuestOrderInContext(http as unknown as APIRequestContext, 'synthetic-token', [], recipient);
    expect('email' in placementBody(http.post)).toBe(false);
    expect(placed.passwordEmail).toBe(true);
    expect(http.get, 'the caller already holds the CSRF token').not.toHaveBeenCalled();
    expect(http.dispose).not.toHaveBeenCalled();
  });

  it('checks the expected method and status of a placement body, COD and PLACED by default', () => {
    expect(expectPlacementBody({ order: onlineOrder, replayed: true }, { status: 200, guest: true, method: 'ONLINE' }).order
      .paymentMethod).toBe('ONLINE');
    expect(() => expectPlacementBody({ order: onlineOrder, replayed: true }, { status: 200, guest: true })).toThrow();
    expect(() => expectPlacementBody({ order: placedOrder, replayed: true }, { status: 200, guest: true, method: 'ONLINE' }))
      .toThrow();
    const confirmed = { order: { ...onlineOrder, status: 'CONFIRMED' }, replayed: true };
    expect(() => expectPlacementBody(confirmed, { status: 200, guest: true, method: 'ONLINE' })).toThrow();
    expect(expectPlacementBody(confirmed, { status: 200, guest: true, method: 'ONLINE', orderStatus: 'CONFIRMED' }).order.status)
      .toBe('CONFIRMED');
  });

  it('opens a guest placement with the method and returns the live context and the sent body', async () => {
    const http = fakeContext(onlineOrder);
    const placed = await openGuestPlacement({ request: { newContext: async () => http } as unknown as APIRequest },
      [], recipient, 'ONLINE');
    expect(placed.http).toBe(http);
    expect(placed.csrf).toBe('synthetic-token');
    expect(placed.body).toMatchObject({ paymentMethod: 'ONLINE', expectedTotal: checkoutTotal('0.00'), address: recipient });
    expect(JSON.parse(String((http.post.mock.calls[1]?.[1] as { data: string }).data))).toEqual(placed.body);
    expect(placed.answer.order.paymentMethod).toBe('ONLINE');
    expect(http.dispose, 'the caller disposes the context').not.toHaveBeenCalled();
  });

  it('disposes the opened context when a step fails, and the COD wrapper still disposes it on success', async () => {
    const failing = fakeContext(onlineOrder);
    await expect(openGuestPlacement({ request: { newContext: async () => failing } as unknown as APIRequest }, [], recipient,
      'COD')).rejects.toThrow();
    expect(failing.dispose).toHaveBeenCalledTimes(1);
    const http = fakeContext(placedOrder);
    await placeGuestOrderThroughApi({ request: { newContext: async () => http } as unknown as APIRequest }, [], recipient);
    expect(JSON.parse(String((http.post.mock.calls[1]?.[1] as { data: string }).data)).paymentMethod).toBe('COD');
    expect(http.dispose).toHaveBeenCalledTimes(1);
  });

  it('matches both initiation routes, and only them, as initiation requests', () => {
    expect(checkoutRouteOf(`${apiUrl}${checkoutRoutes.guestPaymentAttempts}`)).toBe(checkoutRoutes.guestPaymentAttempts);
    expect(checkoutRouteOf(`${apiUrl}${checkoutRoutes.accountPaymentAttempts}`)).toBe(checkoutRoutes.accountPaymentAttempts);
    expect(isInitiationRequest(fakeRequest('POST', `${apiUrl}${checkoutRoutes.guestPaymentAttempts}`))).toBe(true);
    expect(isInitiationRequest(fakeRequest('POST', `${apiUrl}${checkoutRoutes.accountPaymentAttempts}`))).toBe(true);
    expect(isInitiationRequest(fakeRequest('OPTIONS', `${apiUrl}${checkoutRoutes.accountPaymentAttempts}`))).toBe(false);
    expect(isInitiationRequest(fakeRequest('POST', `${apiUrl}${checkoutRoutes.guestOrders}`))).toBe(false);
    expect(isPlacementRequest(fakeRequest('POST', `${apiUrl}${checkoutRoutes.guestPaymentAttempts}`))).toBe(false);
    expect(isInitiationRequest(fakeRequest('POST', `${apiUrl}/api/payments/sslcommerz/return`))).toBe(false);
  });

  it('records an initiation request as the initiation kind with its attemptKey', () => {
    const handlers: Record<string, (value: unknown) => void> = {};
    const page = { on: (event: string, handler: (value: unknown) => void) => { handlers[event] = handler; } };
    const record = recordCheckout(page as never);
    const body = { trackingNumber: 'MW-7K3Q-92XD', attemptKey: '1b4e28ba-2fa1-41d2-883f-0016d3cca427', expectedAmount: '206.25' };
    const request = (url: string, data: unknown) => ({
      method: () => 'POST', url: () => url, postData: () => JSON.stringify(data),
      postDataJSON: () => data, headers: () => ({ 'content-type': 'application/json' }),
    });
    const sent = request(`${apiUrl}${checkoutRoutes.accountPaymentAttempts}`, body);
    handlers.response?.({ request: () => sent, status: () => 201 });
    handlers.requestfailed?.(sent);
    handlers.response?.({ request: () => sent, status: () => 401 });
    expect(record.initiations()).toHaveLength(2);
    expect(record.initiations()[0]).toMatchObject({ kind: 'initiation', route: checkoutRoutes.accountPaymentAttempts,
      status: 201, body: null, initiation: body });
    expect(record.attemptKeys()).toEqual([body.attemptKey]);
    expect(record.placements()).toHaveLength(0);
  });

  it('fills the Ticket 27 copy templates', () => {
    expect(checkoutCopy.payNow('৳206.25')).toBe('Pay ৳206.25 online');
    expect(checkoutCopy.payOnlineNote('৳206.25')).toBe('Pay ৳206.25 online to complete your order.');
    expect(checkoutCopy.payOnlineMethods).toBe('bKash, Nagad, Rocket, card');
  });
});
