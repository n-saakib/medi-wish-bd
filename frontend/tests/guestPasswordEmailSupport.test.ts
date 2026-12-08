import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { APIRequest, APIRequestContext, APIResponse } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import {
  checkoutOptionsSettled, emailsToOthers, expectPasswordEmail, expectSendResult, expectSentBody, guestEmailCopy, guestEmailRoutes,
  isCheckoutOptionsRequest, isPasswordEmailRequest, passwordEmailsTo, placeBoundGuestOrder, readGuestEmailOption,
  recordOptionsReads, sendOutcomeRows, sendPasswordEmail, sendResultKeys, syntheticCheckoutEmail, withGuestEmailOption,
} from './browser/guestPasswordEmailSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 32 browser specs trust these helpers to tell a three-key, address-free send answer from a leak, to restore
// the global option even when a case fails, to keep one guest's binding across placements, and to find the password
// email by its recipient only: a check that accepted an echoed address, a scope that left the option on, or a capture
// filter that also took an SMS would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const orderId = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const commandId = '9f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const password = 'Q7NB-3XKF-8MPA';
const trackingNumber = 'MW-7K3Q-92XD';
const email = 'guest.0a1b2c3d4e5f@example.test';
const placedOrder = {
  trackingNumber, status: 'PLACED', paymentMethod: 'COD', placedAt: '2026-12-09T09:15:30.123456Z',
  summary: { items: '23.00', saving: '0.00', deliveryFee: '17.25', total: '40.25' },
};

function fakeResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  const all = { 'cache-control': 'no-store', 'x-request-id': 'request-1', 'content-type': 'application/json', ...headers };
  return { status: () => status, url: () => `${apiUrl}/x`, text: async () => text, json: async () => body, headers: () => all };
}

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('contract', () => {
  it('names the plan routes and keeps the answer keys sorted', () => {
    expect(guestEmailRoutes).toEqual({
      settingsPage: '/admin/settings', setting: '/api/admin/settings/guest-password-email',
      options: '/api/checkout/options', send: '/api/checkout/guest-orders/password-email',
    });
    expect(sendResultKeys).toEqual([...sendResultKeys].sort());
  });

  it('holds the exact UI strings of plan D11 to D13', () => {
    expect(guestEmailCopy.checkoutLabel).toBe('Email (optional)');
    expect(guestEmailCopy.checkoutHint).toBe('Only used if you ask us to email your password.');
    expect(guestEmailCopy.action).toBe('Email it to me');
    expect(guestEmailCopy.sent).toBe('We emailed your Tracking Number and password to the address you gave.');
    expect(guestEmailCopy.unavailable).toBe('Email isn\'t available for this order now. Copy your password before leaving.');
    expect(guestEmailCopy.tryAgain).toBe('Try again');
  });

  it('makes a fresh lower-case email on the reserved domain each time', () => {
    const first = syntheticCheckoutEmail();
    expect(first).toMatch(/^guest\.[0-9a-f]{12}@example\.test$/);
    expect(first).not.toBe(syntheticCheckoutEmail());
  });

  it('matches only the send and options requests on the API origin', () => {
    const send = new URL(`${apiUrl}${guestEmailRoutes.send}`);
    expect(isPasswordEmailRequest(send, 'POST')).toBe(true);
    expect(isPasswordEmailRequest(send, 'GET')).toBe(false);
    expect(isPasswordEmailRequest(new URL(`${apiUrl}/api/checkout/guest-orders`), 'POST')).toBe(false);
    expect(isPasswordEmailRequest(new URL(`http://example.test${guestEmailRoutes.send}`), 'POST')).toBe(false);
    expect(isCheckoutOptionsRequest(new URL(`${apiUrl}${guestEmailRoutes.options}`), 'GET')).toBe(true);
    expect(isCheckoutOptionsRequest(new URL(`${apiUrl}${guestEmailRoutes.options}`), 'POST')).toBe(false);
  });
});

describe('options read waits', () => {
  type FakePage = Parameters<typeof checkoutOptionsSettled>[0];
  const request = (path: string, method = 'GET', response: unknown = null) =>
    ({ url: () => `${apiUrl}${path}`, method: () => method, response: async () => response });
  const fakePage = () => new EventEmitter() as EventEmitter & FakePage;

  it('settles with the options response, ignoring other requests, and stops listening', async () => {
    const page = fakePage();
    const answer = { status: () => 200 };
    const settled = checkoutOptionsSettled(page);
    page.emit('requestfinished', request('/api/cart/quote', 'POST', { status: () => 201 }));
    page.emit('requestfinished', request(guestEmailRoutes.options, 'GET', answer));
    await expect(settled).resolves.toBe(answer);
    expect(page.listenerCount('requestfinished') + page.listenerCount('requestfailed')).toBe(0);
  });

  it('settles with null when the options read fails', async () => {
    const page = fakePage();
    const settled = checkoutOptionsSettled(page);
    page.emit('requestfailed', request(guestEmailRoutes.send, 'POST'));
    page.emit('requestfailed', request(guestEmailRoutes.options));
    await expect(settled).resolves.toBeNull();
  });

  it('rejects when no options read ends in time', async () => {
    const page = fakePage();
    await expect(checkoutOptionsSettled(page, 5)).rejects.toThrow('did not settle');
    expect(page.listenerCount('requestfinished')).toBe(0);
  });

  it('counts only options reads', () => {
    const page = fakePage();
    const reads = recordOptionsReads(page);
    page.emit('request', request(guestEmailRoutes.send, 'POST'));
    expect(reads.count()).toBe(0);
    page.emit('request', request(guestEmailRoutes.options));
    expect(reads.count()).toBe(1);
  });
});

describe('send answers and bodies', () => {
  const sent = { commandId, outcome: 'SENT', replayed: false };

  it('accepts exactly the three keys with the expected values', async () => {
    const result = await expectSendResult(fakeResponse(200, sent) as unknown as APIResponse,
      { outcome: 'SENT', replayed: false, commandId: commandId.toUpperCase() }, [password, email, trackingNumber]);
    expect(result).toEqual(sent);
  });

  it('refuses an echoed address or password, an extra key, another outcome and a missing no-store', async () => {
    const check = (body: unknown, headers: Record<string, string> = {}) => expectSendResult(
      fakeResponse(200, body, headers) as unknown as APIResponse, { outcome: 'SENT', replayed: false }, [password, email]);
    await expect(check({ ...sent, to: email.toUpperCase() })).rejects.toThrow();
    await expect(check({ ...sent, password })).rejects.toThrow();
    await expect(check({ ...sent, outcome: 'UNKNOWN' })).rejects.toThrow();
    await expect(check({ ...sent, replayed: true })).rejects.toThrow();
    await expect(check(sent, { 'cache-control': 'private' })).rejects.toThrow();
    try {
      await check({ ...sent, to: email });
    } catch (error) {
      expect(String(error)).not.toContain(email);
    }
  });

  it('checks a recorded send body has exactly commandId, trackingNumber and password', () => {
    expect(expectSentBody(JSON.stringify({ commandId, trackingNumber, password }))).toEqual({ commandId, trackingNumber, password });
    expect(() => expectSentBody(JSON.stringify({ commandId, trackingNumber, password, email }))).toThrow();
    expect(() => expectSentBody(JSON.stringify({ commandId: 'x', trackingNumber, password }))).toThrow();
    expect(() => expectSentBody(null)).toThrow();
  });

  it('sends a fresh commandId with the CSRF header, overrides on top, and no header without a token', async () => {
    const post = vi.fn(async () => fakeResponse(200, sent));
    const http = { post } as unknown as APIRequestContext;
    await sendPasswordEmail(http, 'synthetic-token', { trackingNumber, password });
    await sendPasswordEmail(http, null, { trackingNumber, password, commandId, email });
    const calls = post.mock.calls as unknown as [string, { data: string; headers: Record<string, string> }][];
    expect(calls[0][0]).toBe(`${apiUrl}${guestEmailRoutes.send}`);
    const first = JSON.parse(calls[0][1].data) as Record<string, unknown>;
    expect(Object.keys(first).sort()).toEqual(['commandId', 'password', 'trackingNumber']);
    expect(String(first.commandId)).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[0][1].headers['X-XSRF-TOKEN']).toBe('synthetic-token');
    expect(JSON.parse(calls[1][1].data)).toEqual({ commandId, trackingNumber, password, email });
    expect('X-XSRF-TOKEN' in calls[1][1].headers).toBe(false);
  });
});

describe('placeBoundGuestOrder', () => {
  const quote = { lines: [], summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 }, pricedOn: '2026-12-09' };
  const recipient = { recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'House 1', city: 'Dhaka' };
  const fakeContext = () => ({
    get: vi.fn(async () => fakeResponse(200, { csrfToken: 'synthetic-token' })),
    fetch: vi.fn(async () => fakeResponse(200, quote)),
    post: vi.fn()
      .mockResolvedValueOnce(fakeResponse(204, null))
      .mockResolvedValueOnce(fakeResponse(201, { order: placedOrder, replayed: false, guestPassword: password, passwordEmail: true })),
    dispose: vi.fn(async () => undefined),
  });

  it('creates a context, keeps it open and returns it with the token and the placement', async () => {
    const http = fakeContext();
    const newContext = vi.fn(async () => http);
    const placed = await placeBoundGuestOrder({ request: { newContext } as unknown as APIRequest }, [], recipient, { email });
    expect(newContext).toHaveBeenCalledWith({ baseURL: apiUrl });
    expect(placed.http).toBe(http);
    expect([placed.token, placed.trackingNumber, placed.password, placed.body.passwordEmail])
      .toEqual(['synthetic-token', trackingNumber, password, true]);
    expect(JSON.parse((http.post.mock.calls[1] as unknown as [string, { data: string }])[1].data).email).toBe(email);
    expect(http.dispose, 'the caller disposes it').not.toHaveBeenCalled();
  });

  it('given a context and token, places in it without a new context or CSRF read', async () => {
    const http = fakeContext();
    const newContext = vi.fn();
    const placed = await placeBoundGuestOrder({ request: { newContext } as unknown as APIRequest }, [], recipient,
      { http: http as unknown as APIRequestContext, token: 'held-token' });
    expect(newContext).not.toHaveBeenCalled();
    expect(http.get).not.toHaveBeenCalled();
    expect(placed.token).toBe('held-token');
    const headers = http.post.mock.calls.map((call) => (call as unknown as [string, { headers: Record<string, string> }])[1]
      .headers['X-XSRF-TOKEN']);
    expect(headers).toEqual(['held-token', 'held-token']);
    expect('email' in JSON.parse((http.post.mock.calls[1] as unknown as [string, { data: string }])[1].data)).toBe(false);
  });

  it('disposes a context it created when a step fails', async () => {
    const http = { ...fakeContext(), get: vi.fn(async () => fakeResponse(503, {})) };
    await expect(placeBoundGuestOrder({ request: { newContext: async () => http } as unknown as APIRequest }, [], recipient))
      .rejects.toThrow();
    expect(http.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('withGuestEmailOption', () => {
  function fakeSession(initial: boolean) {
    let value = initial;
    const writes: boolean[] = [];
    const call = vi.fn(async (method: string, _path: string, options: { data?: string } = {}) => {
      if (method === 'PUT') {
        value = (JSON.parse(options.data ?? '{}') as { enabled: boolean }).enabled;
        writes.push(value);
      }
      return fakeResponse(200, { enabled: value });
    });
    return { session: { call } as unknown as ApiSession, writes, value: () => value };
  }

  it('sets the value for the body and restores the prior one', async () => {
    const fake = fakeSession(false);
    const seen = await withGuestEmailOption(fake.session, true, () => readGuestEmailOption(fake.session));
    expect(seen).toBe(true);
    expect(fake.writes).toEqual([true, false]);
    expect(fake.value()).toBe(false);
  });

  it('restores the prior value when the body fails', async () => {
    const fake = fakeSession(true);
    await expect(withGuestEmailOption(fake.session, false, async () => { throw new Error('case failed'); }))
      .rejects.toThrow('case failed');
    expect(fake.writes).toEqual([false, true]);
  });
});

describe('capture and database readers', () => {
  let directory = '';
  const write = (name: string, body: Record<string, string>) => writeFileSync(path.join(directory, name), JSON.stringify(body));
  const key = '0123456789ABCDEFGHJK';
  const uuid = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
  beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'mw-capture-')); });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('finds only EMAIL files to the recipient and accepts the password email', () => {
    write(`EMAIL-${key}-${uuid}.json`, {
      channel: 'EMAIL', dedupeKey: key, recipient: email, subject: 'Your Medi Wish order', text: `${trackingNumber} ${password}`,
    });
    write(`SMS-${key}-${uuid.replace('3f', '4f')}.json`, { channel: 'SMS', dedupeKey: key, recipient: email, text: trackingNumber });
    write(`EMAIL-${key}-${uuid.replace('3f', '5f')}.json`, {
      channel: 'EMAIL', dedupeKey: key, recipient: 'other@example.test', subject: 's', text: 't',
    });
    const files = passwordEmailsTo(directory, email.toUpperCase());
    expect(files).toHaveLength(1);
    expectPasswordEmail(files[0], { recipient: email, password, trackingNumber });
    expect(() => expectPasswordEmail(files[0], { recipient: email, password: 'ABCD-EFGH-JKMN', trackingNumber })).toThrow();
    expect(emailsToOthers(directory, new Set(), [email])).toEqual([`EMAIL-${key}-${uuid.replace('3f', '5f')}.json`]);
    expect(emailsToOthers(directory, new Set([`EMAIL-${key}-${uuid.replace('3f', '5f')}.json`]), [email])).toEqual([]);
  });

  it('refuses a password in the subject', () => {
    write(`EMAIL-${key}-${uuid}.json`, { channel: 'EMAIL', dedupeKey: key, recipient: email, subject: password, text: `${trackingNumber} ${password}` });
    expect(() => expectPasswordEmail(passwordEmailsTo(directory, email)[0], { recipient: email, password, trackingNumber })).toThrow();
  });

  it('reads outcome rows only for a lower-case Order id, as a count and states', () => {
    expect(() => sendOutcomeRows(orderId.toUpperCase())).toThrow('lower-case Order id');
    expect(() => sendOutcomeRows("x' OR '1'='1")).toThrow('lower-case Order id');
    expect(execFileSync).not.toHaveBeenCalled();
    vi.mocked(execFileSync).mockReturnValueOnce('{"count" : 2, "states" : ["SENT","UNKNOWN"]}');
    expect(sendOutcomeRows(orderId)).toEqual({ count: 2, states: ['SENT', 'UNKNOWN'] });
    const sql = (vi.mocked(execFileSync).mock.calls[0][2] as { input: string }).input;
    expect(sql).toContain(`FROM ${schema}.guest_password_emails e WHERE e.order_id = '${orderId}'`);
    expect(sql.slice(0, sql.indexOf(' FROM '))).not.toMatch(/recipient|subject|password|message/i);
  });
});
