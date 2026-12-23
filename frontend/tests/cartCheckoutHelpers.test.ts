import { execFileSync } from 'node:child_process';
import type { Request } from '@playwright/test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  accountCartPaths, accountCartRoute, accountCartSuffix, appliedCalls, cartQuantities, expectAccountCart,
  type AccountCart, type CartCall,
} from './browser/cartSupport';
import {
  checkoutRouteOf, checkoutRoutes, containmentPattern, expectPlacementBody, guestPasswordPattern, isDeliveryFeeRequest,
  isGuestBindingRequest, isPlacementRequest, orderIdOf, orderScopeSql, parseStoredPlacement, secretForms,
  trackingNumberPattern,
} from './browser/checkoutSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// Unit tests of the cart and checkout browser helpers: a lenient validator, pattern or matcher would hide a leak or a
// contract break in the specs. Each helper has its own top-level describe, so it can be deleted together with the helper.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

describe('cartSupport', () => {
  describe('Ticket 24 account cart helpers', () => {
    const idA = '0f0e0d0c-0b0a-4908-8706-050403020100';
    const idB = '1f0e0d0c-0b0a-4908-8706-050403020100';
    const idC = '2f0e0d0c-0b0a-4908-8706-050403020100';
    const mergeId = '3f0e0d0c-0b0a-4908-8706-050403020100';
    const price = { sellingPrice: '30.00', mrp: null, price: '30.00', saving: '0.00', discount: null };
    const available = (productId: string, quantity: number) => ({
      productId, quantity, status: 'AVAILABLE' as const,
      product: { name: 'Synthetic tablet', genericName: null, saleUnit: 'Strip of 10 tablets', image: null },
      price, lineTotal: (30 * quantity).toFixed(2), lineSaving: '0.00',
    });
    const unavailable = (productId: string, quantity: number) => ({
      productId, quantity, status: 'UNAVAILABLE' as const, product: null, price: null, lineTotal: null, lineSaving: null,
    });
    const cart = (overrides: Partial<AccountCart> = {}): AccountCart => ({
      cart: {
        lines: [available(idA, 2), unavailable(idB, 1)],
        summary: { items: '60.00', saving: '0.00', availableLines: 1, unavailableLines: 1 },
        pricedOn: '2026-12-05',
      },
      seenPrices: [{ productId: idA, price: '30.00' }, { productId: idB, price: '12.50' }],
      accountState: 'ACTIVE',
      merge: { mergeId, replayed: false, merged: [idA], capped: [idA], notMerged: [{ productId: idC, reason: 'CART_FULL' }] },
      ...overrides,
    } as AccountCart);
    // Unavailable lines need the fewest checks: each failing row stays quick.
    const lines = [unavailable(idA, 2), unavailable(idB, 1)];
    const withLines = (rows: unknown[], summary: Record<string, unknown> = {}) => cart({ cart: { lines: rows, pricedOn: '2026-12-05',
      summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: rows.length, ...summary } } as never });
    const light = (overrides: Record<string, unknown> = {}) => ({ ...withLines(lines), ...overrides }) as AccountCart;
    const withMerge = (change: Record<string, unknown>) => light({ merge: { ...cart().merge!, ...change } });

    it('accepts a valid cart response, with or without a merge outcome', () => {
      expect(() => expectAccountCart(cart())).not.toThrow();
      // The base of the refused rows below is accepted too, so each of them fails for its one change.
      expect(() => expectAccountCart(light())).not.toThrow();
      expect(() => expectAccountCart(cart({ merge: null, seenPrices: [] }))).not.toThrow();
      expect(() => expectAccountCart(cart({ accountState: 'CLOSURE_REQUESTED' }))).not.toThrow();
      expect(cartQuantities(cart())).toEqual([[idA, 2], [idB, 1]]);
      // A replay may name a merged Product whose line was removed since.
      expect(() => expectAccountCart(cart({
        merge: { mergeId, replayed: true, merged: [idC], capped: [], notMerged: [] },
      }))).not.toThrow();
    });

    it.each<[string, () => [string, unknown][]]>([
      ['answer and lines', () => [
        ['an extra top-level key', light({ userId: 'u' })],
        ['an unknown account state', light({ accountState: 'CLOSED' })],
        ['a quote whose summary does not add up', withLines(lines, { items: '61.00' })],
        ['a duplicate line', withLines([...lines, unavailable(idB, 1)])],
        ['a quantity of 0', withLines([unavailable(idA, 2), unavailable(idB, 0)])],
        ['a quantity above 99', withLines([unavailable(idA, 2), unavailable(idB, 100)])],
      ]],
      ['line limit', () => [
        ['more than 50 lines', { ...withLines(Array.from({ length: 51 }, (_, index) =>
          unavailable(`${String(index).padStart(8, '0')}-0b0a-4908-8706-050403020100`, 1))), seenPrices: [], merge: null }],
      ]],
      ['seen prices', () => [
        ['seen prices that are not a list', light({ seenPrices: null })],
        ['a seen price with an extra key', light({ seenPrices: [{ productId: idA, price: '30.00', name: 'x' }] })],
        ['a seen price that is not unit money', light({ seenPrices: [{ productId: idA, price: '30' }] })],
        ['a seen price for a Product that is not a line', light({ seenPrices: [{ productId: idC, price: '1.00' }] })],
        ['seen prices out of line order',
          light({ seenPrices: [{ productId: idB, price: '12.50' }, { productId: idA, price: '30.00' }] })],
      ]],
      ['merge outcome', () => [
        ['an extra merge key', withMerge({ userId: 'u' })],
        ['a merge without replayed', light({ merge: { mergeId, merged: [], capped: [], notMerged: [] } })],
        ['a replayed that is not a boolean', withMerge({ replayed: 'no' })],
        ['a merge id that is not a lower-case UUID', withMerge({ mergeId: mergeId.toUpperCase() })],
        ['a not-merged entry with an extra key', withMerge({ notMerged: [{ productId: idC, reason: 'CART_FULL', name: 'x' }] })],
        ['an unknown reason', withMerge({ notMerged: [{ productId: idC, reason: 'OTHER' }] })],
        ['a guest id that is not a lower-case UUID',
          withMerge({ notMerged: [{ productId: idC.toUpperCase(), reason: 'CART_FULL' }] })],
        ['a Product both merged and not merged', withMerge({ notMerged: [{ productId: idA, reason: 'UNAVAILABLE' }] })],
        ['a capped Product that was not merged', withMerge({ capped: [idB] })],
        ['a capped Product named twice', withMerge({ capped: [idA, idA] })],
        ['a first-time merge naming a Product that is not a line', withMerge({ merged: [idA, idC], notMerged: [] })],
      ]],
    ])('expectAccountCart refuses one wrong value per check: %s', (_group, rows) => {
      for (const [what, body] of rows()) expect(() => expectAccountCart(body as AccountCart), what).toThrow();
    });

    it('leaves the 401 and failed attempts out of the applied calls and filters by method and path', () => {
      const call = (status: number, method: string, path: string): CartCall => ({ status, method, path, body: null });
      const calls = [
        call(401, 'POST', accountCartPaths.merges), call(200, 'POST', accountCartPaths.merges),
        call(0, 'GET', accountCartPaths.cart), call(200, 'GET', accountCartPaths.cart),
        call(409, 'PUT', accountCartPaths.line(idA)), call(200, 'PUT', accountCartPaths.seenPrices),
      ];
      expect(appliedCalls(calls)).toHaveLength(4);
      expect(appliedCalls(calls, 'POST', accountCartPaths.merges)).toEqual([calls[1]]);
      expect(appliedCalls(calls, 'PUT').map((entry) => entry.status), 'a refusal is an answer').toEqual([409, 200]);
      expect(appliedCalls(calls, 'GET')).toEqual([calls[3]]);
    });

    it('recognises account-cart URLs of the test API only', () => {
      expect(accountCartSuffix(`${apiUrl}${accountCartRoute}`)).toBe('');
      expect(accountCartSuffix(`${apiUrl}${accountCartPaths.line(idA)}`)).toBe(`/lines/${idA}`);
      expect(accountCartSuffix(`${apiUrl}${accountCartPaths.merges}?x=1`)).toBe('/merges');
      expect(accountCartSuffix(`${apiUrl}${accountCartPaths.seenPrices}`)).toBe('/seen-prices');
      expect(accountCartSuffix(`${apiUrl}${accountCartRoute}s`), 'a longer path segment is another route').toBeNull();
      expect(accountCartSuffix(`${apiUrl}/api/cart/quote`), 'the guest quote is not an account-cart route').toBeNull();
      expect(accountCartSuffix(`${apiUrl}/api/user/me`)).toBeNull();
      expect(accountCartSuffix(`https://example.test${accountCartRoute}`), 'another origin').toBeNull();
    });
  });
});

describe('checkoutSupport', () => {
  const placedOrder = {
    trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', paymentMethod: 'COD', placedAt: '2026-12-06T09:15:30.123456Z',
    summary: { items: '189.00', saving: '6.00', deliveryFee: '17.25', total: '206.25' },
  };

  function fakeRequest(method: string, url: string): Request {
    return { method: () => method, url: () => url } as unknown as Request;
  }

  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  describe('Ticket 25 checkout helpers', () => {
    it('accepts only Crockford Base32 Tracking Numbers and guest passwords of the fixed shape', () => {
      expect(trackingNumberPattern.test('MW-7K3Q-92XD')).toBe(true);
      for (const value of ['MW-7K3Q-92XI', 'MW-7K3Q-92XL', 'MW-7K3Q-92XO', 'MW-7K3Q-92XU', 'mw-7k3q-92xd',
        'MW-7K3Q92XD', 'MW-7K3Q-92XDD']) {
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

    it('accepts a guest 201 with a password and a replay without one', () => {
      const created = expectPlacementBody(
        { order: placedOrder, replayed: false, guestPassword: 'H4F7-PQ2M-X9QZ', passwordEmail: false },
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
      expect(() => expectPlacementBody({ order: placedOrder, replayed: false, passwordEmail: false },
        { status: 201, guest: true })).toThrow();
      expect(() => expectPlacementBody(
        { order: { ...placedOrder, summary: { ...placedOrder.summary, deliveryFee: '60.00', total: '249.00' } }, replayed: false },
        { status: 201, guest: false })).toThrow();
      expect(() => expectPlacementBody(
        { order: { ...placedOrder, summary: { ...placedOrder.summary, total: '206.26' } }, replayed: false },
        { status: 201, guest: false })).toThrow();
      expect(() => expectPlacementBody({ order: { ...placedOrder, recipientName: 'x' }, replayed: false },
        { status: 201, guest: false })).toThrow();

      // PLACED on a new Order, the stored status on a replay (Ticket 38 D18).
      const confirmed = { ...placedOrder, status: 'CONFIRMED' };
      expect(expectPlacementBody({ order: confirmed, replayed: true }, { status: 200, guest: false, orderStatus: 'CONFIRMED' })
        .order.status).toBe('CONFIRMED');
      expect(() => expectPlacementBody({ order: confirmed, replayed: true }, { status: 200, guest: false }),
        'PLACED by default').toThrow();
      expect(() => expectPlacementBody({ order: confirmed, replayed: false },
        { status: 201, guest: false, orderStatus: 'CONFIRMED' }), 'a new Order is always PLACED').toThrow();

      // The Ticket 32 boolean passwordEmail stands beside the password, and only there.
      const guest = { order: placedOrder, replayed: false, guestPassword: 'H4F7-PQ2M-X9QZ' };
      expect(expectPlacementBody({ ...guest, passwordEmail: true }, { status: 201, guest: true, passwordEmail: true })
        .passwordEmail).toBe(true);
      expect(() => expectPlacementBody(guest, { status: 201, guest: true }), 'a guest 201 without it').toThrow();
      expect(() => expectPlacementBody({ ...guest, passwordEmail: 'true' }, { status: 201, guest: true }), 'a string')
        .toThrow();
      expect(() => expectPlacementBody({ ...guest, passwordEmail: false }, { status: 201, guest: true, passwordEmail: true }),
        'another value than expected').toThrow();
      expect(() => expectPlacementBody({ order: placedOrder, replayed: true, passwordEmail: true },
        { status: 200, guest: true }), 'on a replay').toThrow();
      expect(() => expectPlacementBody({ order: placedOrder, replayed: false, passwordEmail: false },
        { status: 201, guest: false }), 'on an account answer').toThrow();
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
      expect(containmentPattern('guest.ab12@example.test'), 'a synthetic checkout email (Ticket 32)')
        .toBe('%guest.ab12@example.test%');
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
      vi.stubEnv(testSchemaVariable, schema);
      expect(orderScopeSql(schema, { customer: 'synthetic.user' }))
        .toBe(`o.customer_user_id = (SELECT id FROM ${schema}.users WHERE username = 'synthetic.user')`);
      expect(() => orderScopeSql(schema, { customer: "x' OR '1'='1" })).toThrow('synthetic usernames');

      // orderIdOf has its own Tracking Number guard, before any SQL, and lower-cases the id it reads.
      for (const value of ["MW-7K3Q-92XD' OR '1'='1", 'MW-7K3Q-92XI', '']) {
        expect(() => orderIdOf(value), value).toThrow('orderIdOf accepts only a Tracking Number');
      }
      expect(execFileSync).not.toHaveBeenCalled();
      vi.mocked(execFileSync).mockReturnValueOnce('9F6B2D1E-8A4C-4B7E-9D2F-0A1B2C3D4E5F').mockReturnValueOnce('');
      expect(orderIdOf('MW-7K3Q-92XD')).toBe('9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f');
      expect((vi.mocked(execFileSync).mock.calls[0][2] as { input: string }).input)
        .toBe(`SELECT id FROM ${schema}.orders WHERE tracking_number = 'MW-7K3Q-92XD';`);
      expect(() => orderIdOf('MW-7K3Q-92XD')).toThrow('orderIdOf found no Order');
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
  });
});
