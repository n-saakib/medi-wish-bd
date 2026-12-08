import { execFileSync } from 'node:child_process';
import type { APIRequestContext, Request } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startGatewayStub, type GatewayStub } from './browser/paymentGatewayStub';
import {
  expectAttemptBody, gatewayOrigin, gatewayStub, initiate, initiationBody, isAttemptKey, isInitiationRequest,
  merchantReferencePattern, openAnswerKeys, paymentAttempts, paymentAttemptsSql, paymentCopy, paymentRoutes, reduceOrder,
  reduceOrderSql, storePassword, verifyingAnswerKeys,
} from './browser/paymentSupport';
import { apiUrl, testGatewayStorePasswordVariable, testGatewayUrlVariable, testSchemaVariable } from './browser/testApi';

// The Ticket 27 browser specs trust these helpers to tell one opened attempt from a leak or a duplicate: a body check
// that allowed a reference or a foreign gateway origin, a stub client that mixed other tests' calls, or a fixture that
// broke an Order's totals would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const tracking = 'MW-7K3Q-92XD';
const origin = 'http://127.0.0.1:3119';
const sessionKey = '0123456789abcdef0123456789abcdef';
const open = (overrides: Record<string, unknown> = {}) => ({
  attempt: { state: 'OPEN', amount: '206.25', currency: 'BDT', gatewayUrl: `${origin}/gateway/${sessionKey}`, ...overrides },
  replayed: false,
});
const verifying = { attempt: { state: 'VERIFYING', amount: '206.25', currency: 'BDT' }, replayed: false };

function fakeRequest(method: string, url: string): Request {
  return { method: () => method, url: () => url } as unknown as Request;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('Ticket 27 payment helpers', () => {
  it('names the two initiation routes and matches only them', () => {
    expect(paymentRoutes.guest).toBe('/api/checkout/guest-orders/payment-attempts');
    expect(paymentRoutes.account).toBe('/api/user/me/orders/payment-attempts');
    expect(isInitiationRequest(fakeRequest('POST', `${apiUrl}${paymentRoutes.guest}`))).toBe(true);
    expect(isInitiationRequest(fakeRequest('POST', `${apiUrl}${paymentRoutes.sslcommerzReturn}`))).toBe(false);
  });

  it('accepts an OPEN and a VERIFYING answer with their exact key sets', () => {
    expect(openAnswerKeys).toEqual(['amount', 'currency', 'gatewayUrl', 'state']);
    expect(verifyingAnswerKeys).toEqual(['amount', 'currency', 'state']);
    expect(expectAttemptBody(open(), { status: 201, state: 'OPEN', amount: '206.25', origin }).attempt.gatewayUrl)
      .toBe(`${origin}/gateway/${sessionKey}`);
    expect(expectAttemptBody({ ...open(), replayed: true }, { status: 200, state: 'OPEN', amount: '206.25', origin }).replayed)
      .toBe(true);
    expect(expectAttemptBody(verifying, { status: 201, state: 'VERIFYING', amount: '206.25', origin }).attempt.state)
      .toBe('VERIFYING');
  });

  it('refuses a reference, an id, a foreign origin, another amount, a wrong replay flag or a VERIFYING URL', () => {
    const options = { status: 201 as const, state: 'OPEN' as const, amount: '206.25', origin };
    for (const [what, body] of [
      ['a merchant reference', open({ merchantReference: 'MWP0123456789ABCDEFGHJK' })],
      ['an attempt id', open({ id: '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f' })],
      ['a foreign origin', open({ gatewayUrl: `http://127.0.0.1:9/gateway/${sessionKey}` })],
      ['a non-gateway path', open({ gatewayUrl: `${origin}/elsewhere/${sessionKey}` })],
      ['another amount', open({ amount: '206.26' })],
      ['another currency', open({ currency: 'USD' })],
      ['a non-canonical amount', open({ amount: '206.250' })],
      ['a replay flag on a 201', { ...open(), replayed: true }],
      ['an extra top-level key', { ...open(), orderId: 'x' }],
    ] as [string, unknown][]) {
      expect(() => expectAttemptBody(body, options), what).toThrow();
    }
    expect(() => expectAttemptBody({ attempt: { ...verifying.attempt, gatewayUrl: `${origin}/gateway/${sessionKey}` },
      replayed: false }, { ...options, state: 'VERIFYING' })).toThrow();
    expect(() => expectAttemptBody(verifying, options)).toThrow();
  });

  it('builds an initiation body with a fresh version-4 attemptKey unless one is given', () => {
    const first = initiationBody(tracking, '206.25');
    const second = initiationBody(tracking, '206.25');
    expect(Object.keys(first).sort()).toEqual(['attemptKey', 'expectedAmount', 'trackingNumber']);
    expect(isAttemptKey(first.attemptKey)).toBe(true);
    expect(first.attemptKey).not.toBe(second.attemptKey);
    expect(initiationBody(tracking, '1.00', first.attemptKey).attemptKey).toBe(first.attemptKey);
    expect(isAttemptKey('not-a-key')).toBe(false);
  });

  it('posts a guest initiation with the CSRF header and an account one with the Bearer token', async () => {
    const post = vi.fn(async () => ({}));
    const http = { post } as unknown as APIRequestContext;
    const body = initiationBody(tracking, '206.25');
    await initiate(http, paymentRoutes.guest, body, { csrf: 'synthetic-token' });
    await initiate(http, paymentRoutes.account, body, { bearer: 'synthetic-bearer' });
    await initiate(http, paymentRoutes.account, body);
    const sent = post.mock.calls as unknown as [string, { headers: Record<string, string>; data: string }][];
    expect(sent.map(([url]) => url)).toEqual([`${apiUrl}${paymentRoutes.guest}`, `${apiUrl}${paymentRoutes.account}`,
      `${apiUrl}${paymentRoutes.account}`]);
    expect(sent[0]?.[1].headers).toEqual({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 'synthetic-token' });
    expect(sent[1]?.[1].headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer synthetic-bearer' });
    expect(sent[2]?.[1].headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(sent[0]?.[1].data ?? '')).toEqual(body);
  });

  it('fills the copy templates of impl 7.4 and the online SMS', () => {
    expect(paymentCopy.payNow('৳206.25')).toBe('Pay ৳206.25 online');
    expect(paymentCopy.payOnlineNote('৳206.25')).toBe('Pay ৳206.25 online to complete your order.');
    expect(paymentCopy.onlineSms(tracking, '206.25')).toBe(`Medi Wish: your order ${tracking} is placed. Total Tk 206.25,`
      + ' to be paid online. Keep your Tracking Number to follow your order.');
    expect(merchantReferencePattern.test('MWP0123456789ABCDEFGHJK')).toBe(true);
    expect(merchantReferencePattern.test('MWP0123456789ABCDEFGHJI')).toBe(false);
  });

  it('reads the stub origin and store password only in the shapes the test API sets', () => {
    vi.stubEnv(testGatewayUrlVariable, origin);
    vi.stubEnv(testGatewayStorePasswordVariable, 'a'.repeat(36));
    expect(gatewayOrigin()).toBe(origin);
    expect(storePassword()).toBe('a'.repeat(36));
    vi.stubEnv(testGatewayUrlVariable, 'https://sandbox.sslcommerz.com');
    vi.stubEnv(testGatewayStorePasswordVariable, '');
    expect(() => gatewayOrigin()).toThrow('gateway stub origin');
    expect(() => storePassword()).toThrow('store password');
  });
});

describe('Ticket 27 payment SQL helpers', () => {
  it('reads the attempts of one Order only, oldest first, never the session or the URL itself', () => {
    const sql = paymentAttemptsSql(schema, tracking);
    expect(sql).toContain(`FROM ${schema}.payment_attempts a JOIN ${schema}.orders o ON o.id = a.order_id`);
    expect(sql).toContain(`WHERE o.tracking_number = '${tracking}'`);
    expect(sql).toContain('ORDER BY a.created_at, a.merchant_reference');
    expect(sql).toContain("'hasGatewayUrl', a.gateway_url IS NOT NULL");
    expect(sql).not.toContain('gateway_session');
  });

  it('lowers one unit of a quantity-2 line and every total in one transaction', () => {
    const sql = reduceOrderSql(schema, tracking);
    expect(sql).toMatch(/^BEGIN; .* COMMIT;$/);
    expect(sql).toContain('l.quantity >= 2 ORDER BY l.line_number LIMIT 1');
    expect(sql).toContain('SET quantity = l.quantity - 1, line_total = l.line_total - t.unit_price');
    expect(sql).toContain('items_total = o.items_total - w.unit_price');
    expect(sql).toContain('saving_total = o.saving_total - w.unit_saving');
    expect(sql).toContain('original_total = o.original_total - w.unit_price');
  });

  it('refuses anything but a Tracking Number or a run schema before any SQL', () => {
    vi.stubEnv(testSchemaVariable, schema);
    for (const value of [`${tracking}' OR '1'='1`, 'MW-7K3Q-92XI', '']) {
      expect(() => paymentAttempts(value)).toThrow('paymentAttempts accepts only a Tracking Number');
      expect(() => reduceOrder(value)).toThrow('reduceOrder accepts only a Tracking Number');
    }
    vi.stubEnv(testSchemaVariable, '');
    expect(() => paymentAttempts(tracking)).toThrow('paymentAttempts needs the schema');
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('parses the rows and refuses a reduction that found no line', () => {
    vi.stubEnv(testSchemaVariable, schema);
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '55433');
    const row = { merchantReference: 'MWP0123456789ABCDEFGHJK', state: 'OPEN', amount: '206.25', currency: 'BDT',
      hasGatewayUrl: true };
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify([row])).mockReturnValueOnce('189.00').mockReturnValueOnce('');
    expect(paymentAttempts(tracking)).toEqual([row]);
    expect(reduceOrder(tracking)).toBe('189.00');
    expect(() => reduceOrder(tracking)).toThrow('reduceOrder found no line of quantity 2 or more');
  });
});

describe('Ticket 27 gateway stub client', () => {
  let stub: GatewayStub;
  beforeEach(async () => { stub = await startGatewayStub(0, 'synthetic-store-password', { holdLimitMs: 2_000 }); });
  afterEach(async () => { await stub.close(); });

  const sessionCall = (tranId: string) => fetch(`${stub.origin}/gwprocess/v4/api.php`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ store_passwd: 'synthetic-store-password', tran_id: tranId, total_amount: '206.25' }),
  });

  it('scripts, records, filters by reference and resets the stub', async () => {
    const client = gatewayStub(stub.origin);
    await client.script(['FAILED']);
    expect(await (await sessionCall('MWP0000000000000000000A')).json()).toMatchObject({ status: 'FAILED' });
    expect(await (await sessionCall('MWP0000000000000000000B')).json()).toMatchObject({ status: 'SUCCESS' });
    expect((await client.calls()).calls).toHaveLength(2);
    const mine = await client.callsFor(['MWP0000000000000000000B']);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.step).toBe('SESSION');
    expect(mine[0]?.credentialMatches).toBe(true);
    expect(JSON.stringify(mine)).not.toContain('synthetic-store-password');
    await fetch(`${stub.origin}/gwprocess/v4/api.php`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ tran_id: 'MWP0000000000000000000D', cus_name: 'Synthetic Recipient' }),
    });
    expect((await client.callsForRecipient('Synthetic Recipient')).map((call) => call.fields.tran_id))
      .toEqual(['MWP0000000000000000000D']);
    expect(await client.callsForRecipient('Another Recipient')).toHaveLength(0);
    await client.reset();
    expect((await client.calls()).calls).toHaveLength(0);
  });

  it('holds a call until released and refuses an unknown step before sending it', async () => {
    const client = gatewayStub(stub.origin);
    await client.script(['HOLD']);
    const held = sessionCall('MWP0000000000000000000C');
    await client.held(1);
    await client.release();
    expect(await (await held).json()).toMatchObject({ status: 'SUCCESS' });
    await expect(client.script(['MALFORMED' as never])).rejects.toThrow('Unknown gateway stub step');
  });
});
