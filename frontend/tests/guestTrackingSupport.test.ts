import { execFileSync } from 'node:child_process';
import type { APIRequestContext, APIResponse, BrowserContext, Page } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredOrder } from './browser/checkoutSupport';
import { trackingNumberPattern } from './browser/checkoutSupport';
import {
  accessCookie, browserStoreText, bumpCredentialVersion, credentialVersion, expectOpened, expectSameRefusal,
  expectTrackedOrder, guestAccessCookieName, guestAccessCookiePath, guestTokenClaimKeys, guestTrackingCopy,
  guestTrackingRoutes, isCurrentRequest, isEndRequest, isLookupRequest, lookupAttemptLimit, rotateGuestCredential,
  setCookies, tokenPayload, trackedOrderKeys, trackingApi, unknownTrackingNumber, userCount,
} from './browser/guestTrackingSupport';
import { forbiddenOrderKeys } from './browser/orderHistorySupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 30 browser specs trust these helpers to tell one opened guest Order from a leak: a body check that let an
// `id` through, a refusal check that missed a cookie, a client that normalised a malformed body or a SQL helper that
// took any text would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const tn = 'MW-7K3Q-92XD';
const donor = 'MW-8M4R-03YE';
const sqlSent = () => vi.mocked(execFileSync).mock.calls.map((call) => (call[2] as { input: string }).input);

const stored: StoredOrder = {
  trackingNumber: tn, status: 'PLACED', paymentMethod: 'COD', customerUsername: null,
  guestBindingHash: 'hash', hasVerifier: true, argon2idVerifier: true, placementId: '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f',
  hasFingerprint: true, recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'Synthetic House 1, Road 12',
  city: 'Dhaka', itemsTotal: '54.00', savingTotal: '6.00', deliveryFee: '17.25', originalTotal: '71.25', pricedOn: '2026-12-08',
  lines: [{
    lineNumber: 1, itemType: 'PRODUCT', itemId: '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f', name: 'Cetrizol', genericName: null,
    saleUnit: 'Strip of 10', requireValidation: false, quantity: 2, sellingPrice: '30.00', mrp: '45.00', unitPrice: '27.00',
    unitSaving: '3.00', discountId: null, discountTargetType: null, discountKind: null, discountValue: null, lineTotal: '54.00',
  }],
  outbox: 1,
};
const placedAt = '2026-12-08T09:41:12.123456Z';
const tracked = (overrides: Record<string, unknown> = {}) => ({
  trackingNumber: tn, status: 'PLACED', cancellation: 'SELF_SERVICE', paymentMethod: 'COD', placedAt,
  lines: [{ name: 'Cetrizol', saleUnit: 'Strip of 10', quantity: 2, originalQuantity: 2, unitPrice: '27.00', lineTotal: '54.00' }],
  summary: { items: '54.00', saving: '6.00', deliveryFee: '17.25', total: '71.25', originalTotal: '71.25' },
  delivery: { recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'Synthetic House 1, Road 12', city: 'Dhaka' },
  payment: { paid: null, refunded: '0.00', canRequestRefund: false, refund: null },
  ...overrides,
});

const accessSetCookie = `${guestAccessCookieName}=a.b.c; Path=/api/guest-orders; HttpOnly; SameSite=Strict`;

function fakeResponse(status: number, body: unknown, headers: Record<string, string> = {}, cookies: string[] = []): APIResponse {
  const text = body === '' ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  const all = { 'cache-control': 'no-store', 'x-request-id': 'request-1', ...headers };
  return {
    status: () => status, text: async () => text, json: async () => JSON.parse(text) as unknown, headers: () => all,
    headersArray: () => [...Object.entries(all).map(([name, value]) => ({ name, value })),
      ...cookies.map((value) => ({ name: 'Set-Cookie', value }))],
  } as unknown as APIResponse;
}

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('contract', () => {
  it('names the routes and pages without any identifier', () => {
    expect(guestTrackingRoutes).toEqual({
      csrf: '/api/auth/csrf', lookup: '/api/guest-orders/lookup', current: '/api/guest-orders/current',
      formPage: '/track', orderPage: '/track/order',
    });
    expect(guestAccessCookieName).toBe('MW_GUEST_ORDER');
    expect(guestAccessCookiePath).toBe('/api/guest-orders');
    expect(lookupAttemptLimit).toBe(5);
  });

  it('keeps the tracked keys sorted, without id and without any forbidden key', () => {
    expect(trackedOrderKeys).toEqual(['cancellation', 'delivery', 'lines', 'payment', 'paymentMethod', 'placedAt', 'status',
      'summary', 'trackingNumber']);
    expect(trackedOrderKeys).not.toContain('id');
    expect(trackedOrderKeys.filter((key) => forbiddenOrderKeys.includes(key))).toEqual([]);
    expect(guestTokenClaimKeys).toEqual([...guestTokenClaimKeys].sort());
  });

  it('pins the copy of plan §7.2–7.5', () => {
    expect(guestTrackingCopy.mismatch).toBe('Tracking Number and password don’t match.');
    expect(guestTrackingCopy.tooManyAttempts).toBe('Too many tries. Wait 10 minutes and try again.');
    expect(guestTrackingCopy.unavailable).toBe('We couldn’t reach Medi Wish. Try again.');
    expect(guestTrackingCopy.accessEnded).toBe('Enter your Tracking Number and password again.');
  });
});

describe('expectTrackedOrder', () => {
  it('accepts the stored snapshot with the placement placedAt', () => {
    expect(expectTrackedOrder(tracked(), stored, { placedAt }).summary.total).toBe('71.25');
  });

  it('refuses an id, an extra key, a changed line name and a changed total', () => {
    expect(() => expectTrackedOrder(tracked({ id: '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f' }), stored, { placedAt })).toThrow();
    expect(() => expectTrackedOrder(tracked({ customerUserId: null }), stored, { placedAt })).toThrow();
    expect(() => expectTrackedOrder(tracked({ lines: [{ ...tracked().lines[0], name: 'Renamed' }] }), stored, { placedAt }))
      .toThrow();
    expect(() => expectTrackedOrder(tracked({ summary: { ...tracked().summary, total: '71.26' } }), stored, { placedAt }))
      .toThrow();
    expect(() => expectTrackedOrder(tracked(), stored, { placedAt: '2026-12-08T09:41:12Z' })).toThrow();
  });

  it('Ticket 38: checks cancellation like the account detail and refuses a version key', () => {
    expect(expectTrackedOrder(tracked(), stored, { placedAt, cancellation: 'SELF_SERVICE' }).cancellation).toBe('SELF_SERVICE');
    expect(() => expectTrackedOrder(tracked(), stored, { placedAt, cancellation: 'SUPPORT' })).toThrow();
    expect(() => expectTrackedOrder(tracked({ cancellation: 'NONE' }), stored, { placedAt })).toThrow();
    expect(() => expectTrackedOrder(tracked({ version: 1 }), stored, { placedAt })).toThrow();
  });
});

describe('expectOpened', () => {
  it('accepts a 204 with no body, no-store and one session access cookie', async () => {
    await expect(expectOpened(fakeResponse(204, '', {}, [accessSetCookie]))).resolves.toBeUndefined();
  });

  it('refuses a 200 with a body, a missing cookie, a missing no-store and a persistent or clearing cookie', async () => {
    await expect(expectOpened(fakeResponse(200, tracked(), {}, [accessSetCookie]))).rejects.toThrow();
    await expect(expectOpened(fakeResponse(204, ''))).rejects.toThrow();
    await expect(expectOpened(fakeResponse(204, '', { 'cache-control': 'private' }, [accessSetCookie]))).rejects.toThrow();
    await expect(expectOpened(fakeResponse(204, '', {}, [`${accessSetCookie}; Max-Age=0`]))).rejects.toThrow();
    await expect(expectOpened(fakeResponse(204, '', {}, [accessSetCookie, accessSetCookie]))).rejects.toThrow();
    await expect(expectOpened(fakeResponse(204, '', {}, [accessSetCookie.replace('SameSite=Strict', 'SameSite=Lax')])))
      .rejects.toThrow();
  });

  it('parses Set-Cookie attributes case-insensitively, one cookie per line', async () => {
    const cookies = await setCookies(fakeResponse(204, '', {}, [`${accessSetCookie}\nXSRF-TOKEN=t; Path=/`]));
    expect(cookies.map((cookie) => cookie.name)).toEqual([guestAccessCookieName, 'XSRF-TOKEN']);
    expect(cookies[0].attributes).toEqual({ path: '/api/guest-orders', httponly: '', samesite: 'Strict' });
  });
});

describe('expectSameRefusal', () => {
  const failed = (requestId: string, message = 'The identifier or password is invalid.', cookies: string[] = []) =>
    fakeResponse(401, { code: 'AUTHENTICATION_FAILED', message, requestId }, { 'x-request-id': requestId }, cookies);
  const expected = { status: 401, code: 'AUTHENTICATION_FAILED' };

  it('accepts equal envelopes apart from requestId', async () => {
    await expect(expectSameRefusal([failed('r1'), failed('r2')], expected, [tn])).resolves.toBeUndefined();
  });

  it('refuses a differing message, a leaked value, a missing no-store and a cookie set on a refusal', async () => {
    await expect(expectSameRefusal([failed('r1'), failed('r2', 'Wrong password.')], expected, [])).rejects.toThrow();
    await expect(expectSameRefusal([failed('r1', `No ${tn}.`)], expected, [tn])).rejects.toThrow();
    const cached = fakeResponse(401, { code: 'AUTHENTICATION_FAILED', message: 'm', requestId: 'r3' },
      { 'x-request-id': 'r3', 'cache-control': 'private' });
    await expect(expectSameRefusal([cached], expected, [])).rejects.toThrow();
    await expect(expectSameRefusal([failed('r4', undefined, [accessSetCookie])], expected, [])).rejects.toThrow();
  });
});

describe('tokenPayload', () => {
  it('decodes the payload of a signed token and refuses anything else', () => {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = `${part({ alg: 'HS256' })}.${part({ aud: ['medi-wish-guest-order'], ver: 1 })}.c2ln`;
    expect(tokenPayload(token)).toEqual({ aud: ['medi-wish-guest-order'], ver: 1 });
    expect(() => tokenPayload('opaque')).toThrow('does not hold a signed token');
    expect(() => tokenPayload(`a.${Buffer.from('[1]').toString('base64url')}.c`)).toThrow('not a JSON object');
  });
});

describe('trackingApi', () => {
  function fakeHttp() {
    const fetch = vi.fn(async () => fakeResponse(204, ''));
    const get = vi.fn(async () => fakeResponse(200, { csrfToken: 'synthetic-token' }));
    return { fetch, get, http: { fetch, get } as unknown as APIRequestContext };
  }

  it('sends the CSRF header only when asked and the body exactly as given', async () => {
    const { fetch, http } = fakeHttp();
    const api = trackingApi(http);
    await api.lookup({ trackingNumber: ` ${tn.toLowerCase()} `, password: 'h4f7pq2mx9qz' });
    await api.lookup('{"trackingNumber":', { csrf: false });
    await api.lookup('{}', { contentType: 'text/plain' });
    await api.current('?mobile=01712345678');
    await api.end({ csrf: false });
    await api.end();
    expect(fetch.mock.calls).toEqual([
      [`${apiUrl}/api/guest-orders/lookup`, { method: 'POST', headers: { 'Content-Type': 'application/json',
        'X-XSRF-TOKEN': 'synthetic-token' }, data: `{"trackingNumber":" ${tn.toLowerCase()} ","password":"h4f7pq2mx9qz"}` }],
      [`${apiUrl}/api/guest-orders/lookup`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        data: '{"trackingNumber":' }],
      [`${apiUrl}/api/guest-orders/lookup`, { method: 'POST', headers: { 'Content-Type': 'text/plain',
        'X-XSRF-TOKEN': 'synthetic-token' }, data: '{}' }],
      [`${apiUrl}/api/guest-orders/current?mobile=01712345678`, { method: 'GET' }],
      [`${apiUrl}/api/guest-orders/current`, { method: 'DELETE', headers: {} }],
      [`${apiUrl}/api/guest-orders/current`, { method: 'DELETE', headers: { 'X-XSRF-TOKEN': 'synthetic-token' } }],
    ]);
  });
});

describe('accessCookie', () => {
  const cookie = (name: string) => ({ name, value: 'v', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true,
    secure: false, sameSite: 'Strict' as const });

  it('picks only the access cookie of a browser context or a request context', async () => {
    const browser = { cookies: async () => [cookie('XSRF-TOKEN'), cookie(guestAccessCookieName)] } as unknown as BrowserContext;
    expect((await accessCookie(browser))?.name).toBe(guestAccessCookieName);
    const request = { storageState: async () => ({ cookies: [cookie('MW_GUEST_CHECKOUT')], origins: [] }) } as unknown as
      APIRequestContext;
    expect(await accessCookie(request)).toBeNull();
    const withAccess = { storageState: async () => ({ cookies: [cookie(guestAccessCookieName)], origins: [] }) } as unknown as
      APIRequestContext;
    expect((await accessCookie(withAccess))?.name).toBe(guestAccessCookieName);
  });
});

describe('request matchers', () => {
  const at = (path: string, origin = apiUrl) => new URL(`${origin}${path}`);

  it('matches each guest-order request by method and path on the API origin only', () => {
    expect(isLookupRequest(at('/api/guest-orders/lookup'), 'POST')).toBe(true);
    expect(isLookupRequest(at('/api/guest-orders/lookup'), 'GET')).toBe(false);
    expect(isLookupRequest(at('/api/guest-orders/lookup', 'http://example.test'), 'POST')).toBe(false);
    expect(isCurrentRequest(at('/api/guest-orders/current'), 'GET')).toBe(true);
    expect(isCurrentRequest(at('/api/guest-orders/current?x=1'), 'GET')).toBe(true);
    expect(isCurrentRequest(at('/api/guest-orders/current'), 'DELETE')).toBe(false);
    expect(isCurrentRequest(at('/api/guest-orders/lookup'), 'GET')).toBe(false);
    expect(isEndRequest(at('/api/guest-orders/current'), 'DELETE')).toBe(true);
    expect(isEndRequest(at('/api/guest-orders/current', 'http://example.test'), 'DELETE')).toBe(false);
    expect(isEndRequest(at('/api/guest-orders/current'), 'GET')).toBe(false);
  });
});

describe('database helpers', () => {
  it('draws an unknown Tracking Number of the fixed format and retries on a collision', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1').mockReturnValueOnce('0');
    expect(unknownTrackingNumber()).toMatch(trackingNumberPattern);
    expect(sqlSent()).toHaveLength(2);
    expect(sqlSent()[1]).toMatch(new RegExp(`^SELECT count\\(\\*\\) FROM ${schema}\\.orders WHERE tracking_number = 'MW-`));
  });

  it('reads and bumps the guest credential version of one guest Order', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1').mockReturnValueOnce('2').mockReturnValueOnce('');
    expect(credentialVersion(tn)).toBe(1);
    expect(bumpCredentialVersion(tn)).toBe(2);
    expect(sqlSent()).toEqual([
      `SELECT guest_credential_version FROM ${schema}.orders WHERE tracking_number = '${tn}' AND customer_user_id IS NULL;`,
      `UPDATE ${schema}.orders SET guest_credential_version = guest_credential_version + 1 WHERE tracking_number = '${tn}'`
      + ' AND customer_user_id IS NULL RETURNING guest_credential_version;',
    ]);
    expect(() => credentialVersion(tn)).toThrow('credentialVersion found no guest Order');
  });

  it('copies the donor verifier and bumps the target version in one statement', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('3');
    expect(rotateGuestCredential(tn, donor)).toBe(3);
    expect(sqlSent()).toEqual([`UPDATE ${schema}.orders t SET guest_password_verifier = d.guest_password_verifier,`
      + ' guest_credential_version = t.guest_credential_version + 1'
      + ` FROM ${schema}.orders d WHERE t.tracking_number = '${tn}' AND t.customer_user_id IS NULL`
      + ` AND d.tracking_number = '${donor}' AND d.customer_user_id IS NULL`
      + " AND d.guest_password_verifier LIKE '$argon2id$%' RETURNING t.guest_credential_version;"]);
  });

  it('refuses a non-Tracking-Number argument and target === donor before any SQL', () => {
    for (const value of [`${tn}' OR '1'='1`, 'MW-7K3Q-92XI', '']) {
      expect(() => credentialVersion(value)).toThrow('accepts only a Tracking Number');
      expect(() => bumpCredentialVersion(value)).toThrow('accepts only a Tracking Number');
      expect(() => rotateGuestCredential(value, donor)).toThrow('accepts only a Tracking Number');
      expect(() => rotateGuestCredential(tn, value)).toThrow('accepts only a Tracking Number');
    }
    expect(() => rotateGuestCredential(tn, tn)).toThrow('two different Orders');
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('counts the users of the run schema and refuses a non-numeric answer', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('7').mockReturnValueOnce('');
    expect(userCount()).toBe(7);
    expect(sqlSent()).toEqual([`SELECT count(*) FROM ${schema}.users;`]);
    expect(() => userCount()).toThrow('userCount read no count');
  });

  it('refuses SQL without the schema of the run', () => {
    vi.stubEnv(testSchemaVariable, '');
    expect(() => unknownTrackingNumber()).toThrow('needs the schema');
    expect(() => credentialVersion(tn)).toThrow('needs the schema');
    expect(() => userCount()).toThrow('needs the schema');
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

describe('browserStoreText', () => {
  it('adds IndexedDB names, Cache Storage keys, history.state and the URL to the stored text', async () => {
    const evaluate = vi.fn()
      .mockResolvedValueOnce(['mediwish.cart={}'])
      .mockResolvedValueOnce({ databases: ['idb-name'], cacheKeys: ['cache-key'], historyState: '{"s":1}',
        href: 'http://127.0.0.1:3115/track' });
    const page = { evaluate, context: () => ({ cookies: async () => [{ name: 'XSRF-TOKEN', value: 'x' }] }) } as unknown as Page;
    const text = await browserStoreText(page);
    for (const part of ['mediwish.cart={}', 'XSRF-TOKEN=x', 'idb-name', 'cache-key', '{"s":1}', 'http://127.0.0.1:3115/track']) {
      expect(text).toContain(part);
    }
  });
});
