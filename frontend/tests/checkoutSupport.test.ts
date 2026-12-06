import type { Request } from '@playwright/test';
import { afterEach, describe, expect, it } from 'vitest';
import {
  amountAfter, checkoutCopy, checkoutRouteOf, checkoutRoutes, checkoutTotal, containmentPattern, expectPlacementBody,
  guestPasswordPattern, illustrativeDeliveryFee, isDeliveryFeeRequest, isGuestBindingRequest, isPlacementRequest, moneyPlus,
  orderScopeSql, parseStoredPlacement, secretForms, trackingNumberPattern,
} from './browser/checkoutSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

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
    const created = expectPlacementBody({ order: placedOrder, replayed: false, guestPassword: 'H4F7-PQ2M-X9QZ' },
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
    expect(() => expectPlacementBody({ order: { ...placedOrder, summary: { ...placedOrder.summary, deliveryFee: '60.00', total: '249.00' } },
      replayed: false }, { status: 201, guest: false })).toThrow();
    expect(() => expectPlacementBody({ order: { ...placedOrder, summary: { ...placedOrder.summary, total: '206.26' } },
      replayed: false }, { status: 201, guest: false })).toThrow();
    expect(() => expectPlacementBody({ order: { ...placedOrder, recipientName: 'x' }, replayed: false },
      { status: 201, guest: false })).toThrow();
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
