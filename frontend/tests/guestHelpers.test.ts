import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { APIResponse, BrowserContext, APIRequestContext, Page } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import type { StoredOrder } from './browser/checkoutSupport';
import {
  expectGuestPage, expectGuestResponse, expectSearchRequestBody, forbiddenGuestKeys, isGuestSearchRequest,
} from './browser/guestOrdersSupport';
import {
  emailsToOthers, expectPasswordEmail, expectSendResult, expectSentBody, guestEmailRoutes, isCheckoutOptionsRequest,
  isPasswordEmailRequest, passwordEmailsTo, readGuestEmailOption, recordOptionsReads, sendOutcomeRows,
  withGuestEmailOption,
} from './browser/guestPasswordEmailSupport';
import {
  auditRowsOfCommand, expectGuestAccess, expectRegenerated, expectRegenerationError, expectSentCommand, isRegenerateRequest,
  regenerateBody, regenerationAudit, regenerationErrors, userCredentialFingerprint, withoutKey,
} from './browser/guestPasswordSupport';
import {
  accessCookie, browserStoreText, bumpCredentialVersion, credentialVersion, expectOpened, expectSameRefusal,
  expectTrackedOrder, guestAccessCookieName, isCurrentRequest, isEndRequest, isLookupRequest, rotateGuestCredential,
  setCookies, tokenPayload, userCount,
} from './browser/guestTrackingSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// Unit tests of the guest Order browser helpers: a page or answer oracle, a matcher or a SQL reader that accepted a leak
// or a drift would let a real defect pass the specs. Each helper has its own top-level describe, so it can be deleted
// together with the helper.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

describe('guestOrdersSupport', () => {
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

  describe('expectGuestPage', () => {
    const older = item({ id: idB, placedAt: '2026-12-08T04:42:10Z' });
    const newer = item({ placedAt: '2026-12-08T04:42:10.123456Z' });

    it('accepts newest first, comparing instants as times', () => {
      // '…10.123456Z' sorts before '…10Z' as a string but is the later instant.
      expect(expectGuestPage(page([newer, older]), { page: 0 }).items).toHaveLength(2);
      expect(() => expectGuestPage(page([older, newer]), { page: 0 })).toThrow();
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
      for (const bad of [{ id: idA.toUpperCase() }, { trackingNumber: 'MW-7K3Q-92XI' }, { status: 'SHIPPED' },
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

  describe('request matcher and waiter', () => {
    const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

    it('takes only the search POST on the API origin', () => {
      expect(isGuestSearchRequest(at('/api/staff/guest-orders/search'), 'POST')).toBe(true);
      expect(isGuestSearchRequest(at('/api/staff/guest-orders/search'), 'GET')).toBe(false);
      expect(isGuestSearchRequest(at('/api/staff/guest-orders/search', 'http://example.test'), 'POST')).toBe(false);
      expect(isGuestSearchRequest(at('/api/staff/orders'), 'POST')).toBe(false);
      expect(isGuestSearchRequest(at('/api/staff/guest-orders/search/'), 'POST')).toBe(false);
    });
  });
});

describe('guestPasswordEmailSupport', () => {
  const schema = 'mw_browser_0123456789ab';
  const orderId = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
  const commandId = '9f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
  const password = 'Q7NB-3XKF-8MPA';
  const trackingNumber = 'MW-7K3Q-92XD';
  const email = 'guest.0a1b2c3d4e5f@example.test';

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

  describe('options read waits', () => {
    type FakePage = Parameters<typeof recordOptionsReads>[0];
    const request = (path: string, method = 'GET') => ({ url: () => `${apiUrl}${path}`, method: () => method });
    const fakePage = () => new EventEmitter() as EventEmitter & FakePage;

    it('counts only options reads', () => {
      const page = fakePage();
      const reads = recordOptionsReads(page);
      page.emit('request', request(guestEmailRoutes.send, 'POST'));
      expect(reads.count()).toBe(0);
      page.emit('request', request(guestEmailRoutes.options));
      expect(reads.count()).toBe(1);

      const send = new URL(`${apiUrl}${guestEmailRoutes.send}`);
      expect(isPasswordEmailRequest(send, 'POST')).toBe(true);
      expect(isPasswordEmailRequest(send, 'GET')).toBe(false);
      expect(isPasswordEmailRequest(new URL(`${apiUrl}/api/checkout/guest-orders`), 'POST')).toBe(false);
      expect(isPasswordEmailRequest(new URL(`http://example.test${guestEmailRoutes.send}`), 'POST')).toBe(false);
      expect(isCheckoutOptionsRequest(new URL(`${apiUrl}${guestEmailRoutes.options}`), 'GET')).toBe(true);
      expect(isCheckoutOptionsRequest(new URL(`${apiUrl}${guestEmailRoutes.options}`), 'POST')).toBe(false);
    });
  });

  describe('send answers and bodies', () => {
    const sent = { commandId, outcome: 'SENT', replayed: false };

    it('refuses an echoed address or password, an extra key, another outcome and a missing no-store', async () => {
      const result = await expectSendResult(fakeResponse(200, sent) as unknown as APIResponse,
        { outcome: 'SENT', replayed: false, commandId: commandId.toUpperCase() }, [password, email, trackingNumber]);
      expect(result).toEqual(sent);
      const check = (body: unknown, headers: Record<string, string> = {}) => expectSendResult(
        fakeResponse(200, body, headers) as unknown as APIResponse, { outcome: 'SENT', replayed: false }, [password, email]);
      await expect(check({ ...sent, to: email.toUpperCase() })).rejects.toThrow();
      await expect(check({ ...sent, password })).rejects.toThrow();
      await expect(check({ ...sent, outcome: 'UNKNOWN' })).rejects.toThrow();
      await expect(check({ ...sent, replayed: true })).rejects.toThrow();
      await expect(check(sent, { 'cache-control': 'private' })).rejects.toThrow();
      const error: unknown = await check({ ...sent, to: email }).then(() => undefined, (reason: unknown) => reason);
      expect(error, 'an unmasked address is refused').toBeInstanceOf(Error);
      expect(String(error)).not.toContain(email);
    });

    it('checks a recorded send body has exactly commandId, trackingNumber and password', () => {
      expect(expectSentBody(JSON.stringify({ commandId, trackingNumber, password }))).toEqual({ commandId, trackingNumber, password });
      expect(() => expectSentBody(JSON.stringify({ commandId, trackingNumber, password, email }))).toThrow();
      expect(() => expectSentBody(JSON.stringify({ commandId: 'x', trackingNumber, password }))).toThrow();
      expect(() => expectSentBody(null)).toThrow();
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

    it('restores the prior value when the body fails', async () => {
      const enabling = fakeSession(false);
      expect(await withGuestEmailOption(enabling.session, true, () => readGuestEmailOption(enabling.session))).toBe(true);
      expect(enabling.writes).toEqual([true, false]);
      expect(enabling.value()).toBe(false);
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
      // The same email with the password in its subject is refused.
      write(`EMAIL-${key}-${uuid}.json`, {
        channel: 'EMAIL', dedupeKey: key, recipient: email, subject: password, text: `${trackingNumber} ${password}`,
      });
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
});

describe('guestPasswordSupport', () => {
  const schema = 'mw_browser_0123456789ab';
  const orderId = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
  const commandId = '9f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
  const password = 'Q7NB-3XKF-8MPA';
  const answer = (overrides: Record<string, unknown> = {}) => ({
    commandId, outcome: 'VERIFIED', recordedAt: '2026-12-08T10:15:30.123456Z', credentialVersion: 2, password, replayed: false,
    ...overrides,
  });
  const fresh = { outcome: 'VERIFIED', replayed: false, version: 2 } as const;
  const sqlSent = () => vi.mocked(execFileSync).mock.calls.map((call) => (call[2] as { input: string }).input);

  function fakeResponse(status: number, body: unknown, headers: Record<string, string> = {}): APIResponse {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const all = { 'cache-control': 'no-store', 'x-request-id': 'request-1', ...headers };
    return { status: () => status, text: async () => text, headers: () => all } as unknown as APIResponse;
  }
  const envelope = (code: string, message: string) => ({ code, message, requestId: 'request-1' });

  beforeEach(() => {
    vi.stubEnv(testSchemaVariable, schema);
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '55433');
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  describe('expectRegenerated', () => {
    it('accepts a fresh verified answer and returns its password', () => {
      expect(expectRegenerated(answer(), { ...fresh, commandId })).toBe(password);
      expect(expectRegenerated(answer({ password: null, replayed: true }),
        { ...fresh, replayed: true, recordedAt: '2026-12-08T10:15:30.123456Z' })).toBeNull();
      expect(expectRegenerated(answer({ outcome: 'NOT_VERIFIED', password: null, credentialVersion: 1 }),
        { outcome: 'NOT_VERIFIED', replayed: false, version: 1 })).toBeNull();
    });

    it('refuses drift in keys, ids, times, versions, flags and the password', () => {
      const refused: [string, unknown, Parameters<typeof expectRegenerated>[1]][] = [
        ['an extra key', { ...answer(), history: [] }, fresh],
        ['a missing key', (() => { const rest: Record<string, unknown> = answer(); delete rest.replayed; return rest; })(), fresh],
        ['a non-object', null, fresh],
        ['an upper-case command id', answer({ commandId: commandId.toUpperCase() }), fresh],
        ['another command id', answer(), { ...fresh, commandId: orderId }],
        ['another outcome', answer({ outcome: 'NOT_VERIFIED' }), fresh],
        ['a non-UTC time', answer({ recordedAt: '2026-12-08T16:15:30+06:00' }), fresh],
        ['another recordedAt', answer(), { ...fresh, recordedAt: '2026-12-08T10:15:31Z' }],
        ['another version', answer({ credentialVersion: 3 }), fresh],
        ['the wrong replayed flag', answer({ replayed: true }), fresh],
        ['a missing password on a fresh verified answer', answer({ password: null }), fresh],
        ['a lower-case password', answer({ password: password.toLowerCase() }), fresh],
        ['a password with an excluded letter', answer({ password: 'I7NB-3XKF-8MPA' }), fresh],
        ['a password without hyphens', answer({ password: 'Q7NB3XKF8MPA' }), fresh],
        ['a password on a replay', answer({ replayed: true }), { ...fresh, replayed: true }],
        ['a password on a not-verified answer', answer({ outcome: 'NOT_VERIFIED', credentialVersion: 1 }),
          { outcome: 'NOT_VERIFIED', replayed: false, version: 1 }],
      ];
      for (const [what, body, expected] of refused) expect(() => expectRegenerated(body, expected), what).toThrow();
    });

    it('never prints the password in a failure message', () => {
      try {
        expectRegenerated(answer({ replayed: true }), { ...fresh, replayed: true });
        throw new Error('expected a failure');
      } catch (error) {
        expect(String((error as Error).message).includes(password)).toBe(false);
      }
    });
  });

  describe('expectRegenerationError', () => {
    it('refuses a wrong status, code, message, request id, cache header, extra key or an echoed value', async () => {
      for (const [status, code] of [[400, 'INVALID_REQUEST'], [401, 'AUTHENTICATION_REQUIRED'], [403, 'ACCESS_DENIED'],
        [404, 'NOT_FOUND'], [409, 'STALE_UPDATE'], [409, 'ID_CONFLICT']] as const) {
        await expectRegenerationError(fakeResponse(status, envelope(code, regenerationErrors[code])), status, code, [password]);
      }
      const good = envelope('INVALID_REQUEST', regenerationErrors.INVALID_REQUEST);
      const cases: [string, APIResponse, number, 'INVALID_REQUEST', string[]][] = [
        ['a wrong status', fakeResponse(409, good), 400, 'INVALID_REQUEST', []],
        ['another code', fakeResponse(400, { ...good, code: 'STALE_UPDATE' }), 400, 'INVALID_REQUEST', []],
        ['another message', fakeResponse(400, { ...good, message: 'x' }), 400, 'INVALID_REQUEST', []],
        ['another request id', fakeResponse(400, { ...good, requestId: 'other' }), 400, 'INVALID_REQUEST', []],
        ['a cacheable answer', fakeResponse(400, good, { 'cache-control': 'max-age=60' }), 400, 'INVALID_REQUEST', []],
        ['an extra key', fakeResponse(400, { ...good, detail: 'x' }), 400, 'INVALID_REQUEST', []],
        ['an echoed value', fakeResponse(400, { ...good, message: `${good.message} ${password}` }), 400, 'INVALID_REQUEST', [password]],
      ];
      for (const [what, response, status, code, absent] of cases) {
        await expect(expectRegenerationError(response, status, code, absent), what).rejects.toThrow();
      }
    });
  });

  describe('expectGuestAccess', () => {
    it('refuses a missing key, extra keys, bad versions and the wrong kind', () => {
      expect(expectGuestAccess({ guestAccess: { credentialVersion: 2 } }, 'GUEST', 2)).toBe(2);
      expect(expectGuestAccess({ guestAccess: null }, 'ACCOUNT')).toBeNull();
      for (const [what, detail, kind, version] of [
        ['a missing key', {}, 'GUEST', undefined],
        ['a guest Order with null', { guestAccess: null }, 'GUEST', undefined],
        ['an account Order with guestAccess', { guestAccess: { credentialVersion: 1 } }, 'ACCOUNT', undefined],
        ['an extra key', { guestAccess: { credentialVersion: 1, note: 'x' } }, 'GUEST', undefined],
        ['version 0', { guestAccess: { credentialVersion: 0 } }, 'GUEST', undefined],
        ['a fractional version', { guestAccess: { credentialVersion: 1.5 } }, 'GUEST', undefined],
        ['another version', { guestAccess: { credentialVersion: 1 } }, 'GUEST', 2],
        ['a non-object', null, 'GUEST', undefined],
      ] as [string, unknown, 'GUEST' | 'ACCOUNT', number | undefined][]) {
        expect(() => expectGuestAccess(detail, kind, version), what).toThrow();
      }
    });
  });

  describe('request matcher and sent command', () => {
    it('matches only POST on the command path of the API origin', () => {
      const at = (path: string) => new URL(path, apiUrl);
      expect(isRegenerateRequest(at(`/api/staff/orders/${orderId}/guest-password`), 'POST')).toBe(true);
      expect(isRegenerateRequest(at(`/api/staff/orders/${orderId}/guest-password`), 'GET')).toBe(false);
      expect(isRegenerateRequest(at(`/api/staff/orders/${orderId}/confirm`), 'POST')).toBe(false);
      expect(isRegenerateRequest(at(`/api/staff/orders/${orderId}`), 'GET')).toBe(false);
      expect(isRegenerateRequest(new URL(`http://other.test/api/staff/orders/${orderId}/guest-password`), 'POST')).toBe(false);
    });

    it('checks the five keys and a lower-case command id of a recorded request body', () => {
      const body = regenerateBody(1);
      expect(expectSentCommand(JSON.stringify(body))).toEqual(body);
      expect(() => expectSentCommand(null)).toThrow();
      expect(() => expectSentCommand(JSON.stringify({ ...body, commandId: commandId.toUpperCase() }))).toThrow();
      expect(() => expectSentCommand(JSON.stringify({ ...body, mobile: '01711111111' }))).toThrow();
      expect(() => expectSentCommand(JSON.stringify(withoutKey(body, 'note')))).toThrow();
    });
  });

  describe('database readers', () => {
    it('reads the audit as counts, versions and booleans, never the note', () => {
      vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify([
        { outcome: 'VERIFIED', methods: 'ADDRESS,PRODUCTS', expectedVersion: 1, credentialVersion: 2, actor: 'moderator.m',
          hasRequestId: true, holdsSecret: false, noteStored: true },
        { outcome: 'NOT_VERIFIED', methods: 'OTHER', expectedVersion: 2, credentialVersion: null, actor: null,
          hasRequestId: true, holdsSecret: true, noteStored: true },
      ]));
      const audit = regenerationAudit(orderId, [password]);
      expect(audit).toEqual({
        rows: 2, verified: 1, notVerified: 1, holdsSecret: true, notesStored: true,
        entries: [
          { outcome: 'VERIFIED', methods: 'ADDRESS,PRODUCTS', expectedVersion: 1, credentialVersion: 2, actor: 'moderator.m',
            hasRequestId: true },
          { outcome: 'NOT_VERIFIED', methods: 'OTHER', expectedVersion: 2, credentialVersion: null, actor: null, hasRequestId: true },
        ],
      });
      expect(JSON.stringify(audit).includes('"note"')).toBe(false);
      const [sql] = sqlSent();
      expect(sql).toContain(`FROM ${schema}.guest_password_regenerations r`);
      expect(sql).toContain(`WHERE r.order_id = '${orderId}'`);
      expect(sql).toContain('%$argon2id%');
      expect(sql).toContain(`%${password}%`);
      expect(sql).not.toContain('r.note,');
    });

    it('refuses anything but an Order id, a command id or a mobile before any SQL', () => {
      for (const value of [`${orderId}' OR '1'='1`, orderId.toUpperCase(), 'not-a-uuid', '']) {
        expect(() => regenerationAudit(value)).toThrow('accepts only a lower-case Order id');
        expect(() => auditRowsOfCommand(value)).toThrow('accepts only a lower-case command id');
      }
      for (const value of ['0171111111', `01711111111' OR '1'='1`, '']) {
        expect(() => userCredentialFingerprint(value)).toThrow('accepts only a mobile');
      }
      expect(() => regenerationAudit(orderId, ['bad value with spaces'])).toThrow('accepts only token-like values');
      expect(execFileSync).not.toHaveBeenCalled();
      vi.mocked(execFileSync).mockReturnValueOnce('0123456789abcdef0123456789abcdef').mockReturnValueOnce('');
      expect(userCredentialFingerprint('01711111111')).toBe('0123456789abcdef0123456789abcdef');
      expect(sqlSent()).toEqual([`SELECT md5(string_agg(u::text, '|' ORDER BY u.id)) FROM ${schema}.users u WHERE u.mobile = '01711111111';`]);
      expect(() => userCredentialFingerprint('01711111111')).toThrow('found no User');
    });
  });
});

describe('guestTrackingSupport', () => {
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

  describe('expectTrackedOrder', () => {
    it('refuses an id, an extra key, a changed line name and a changed total', () => {
      expect(expectTrackedOrder(tracked(), stored, { placedAt }).summary.total).toBe('71.25');
      expect(() => expectTrackedOrder(tracked({ id: '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f' }), stored, { placedAt })).toThrow();
      expect(() => expectTrackedOrder(tracked({ customerUserId: null }), stored, { placedAt })).toThrow();
      expect(() => expectTrackedOrder(tracked({ lines: [{ ...tracked().lines[0], name: 'Renamed' }] }), stored, { placedAt }))
        .toThrow();
      expect(() => expectTrackedOrder(tracked({ summary: { ...tracked().summary, total: '71.26' } }), stored, { placedAt }))
        .toThrow();
      expect(() => expectTrackedOrder(tracked(), stored, { placedAt: '2026-12-08T09:41:12Z' })).toThrow();
      expect(expectTrackedOrder(tracked(), stored, { placedAt, cancellation: 'SELF_SERVICE' }).cancellation).toBe('SELF_SERVICE');
      expect(() => expectTrackedOrder(tracked(), stored, { placedAt, cancellation: 'SUPPORT' })).toThrow();
      expect(() => expectTrackedOrder(tracked({ cancellation: 'NONE' }), stored, { placedAt })).toThrow();
      expect(() => expectTrackedOrder(tracked({ version: 1 }), stored, { placedAt })).toThrow();
    });
  });

  describe('expectOpened', () => {
    it('refuses a 200 with a body, a missing cookie, a missing no-store and a persistent or clearing cookie', async () => {
      await expect(expectOpened(fakeResponse(204, '', {}, [accessSetCookie]))).resolves.toBeUndefined();
      await expect(expectOpened(fakeResponse(200, tracked(), {}, [accessSetCookie]))).rejects.toThrow();
      await expect(expectOpened(fakeResponse(204, ''))).rejects.toThrow();
      await expect(expectOpened(fakeResponse(204, '', { 'cache-control': 'private' }, [accessSetCookie]))).rejects.toThrow();
      await expect(expectOpened(fakeResponse(204, '', {}, [`${accessSetCookie}; Max-Age=0`]))).rejects.toThrow();
      await expect(expectOpened(fakeResponse(204, '', {}, [accessSetCookie, accessSetCookie]))).rejects.toThrow();
      await expect(expectOpened(fakeResponse(204, '', {}, [accessSetCookie.replace('SameSite=Strict', 'SameSite=Lax')])))
        .rejects.toThrow();
      const cookies = await setCookies(fakeResponse(204, '', {}, [`${accessSetCookie}\nXSRF-TOKEN=t; Path=/`]));
      expect(cookies.map((cookie) => cookie.name)).toEqual([guestAccessCookieName, 'XSRF-TOKEN']);
      expect(cookies[0].attributes).toEqual({ path: '/api/guest-orders', httponly: '', samesite: 'Strict' });
    });
  });

  describe('expectSameRefusal', () => {
    const failed = (requestId: string, message = 'The identifier or password is invalid.', cookies: string[] = []) =>
      fakeResponse(401, { code: 'AUTHENTICATION_FAILED', message, requestId }, { 'x-request-id': requestId }, cookies);
    const expected = { status: 401, code: 'AUTHENTICATION_FAILED' };

    it('refuses a differing message, a leaked value, a missing no-store and a cookie set on a refusal', async () => {
      await expect(expectSameRefusal([failed('r1'), failed('r2')], expected, [tn])).resolves.toBeUndefined();
      await expect(expectSameRefusal([failed('r1'), failed('r2', 'Wrong password.')], expected, [])).rejects.toThrow();
      await expect(expectSameRefusal([failed('r1', `No ${tn}.`)], expected, [tn])).rejects.toThrow();
      const cached = fakeResponse(401, { code: 'AUTHENTICATION_FAILED', message: 'm', requestId: 'r3' },
        { 'x-request-id': 'r3', 'cache-control': 'private' });
      await expect(expectSameRefusal([cached], expected, [])).rejects.toThrow();
      await expect(expectSameRefusal([failed('r4', undefined, [accessSetCookie])], expected, [])).rejects.toThrow();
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
      const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const token = `${part({ alg: 'HS256' })}.${part({ aud: ['medi-wish-guest-order'], ver: 1 })}.c2ln`;
      expect(tokenPayload(token)).toEqual({ aud: ['medi-wish-guest-order'], ver: 1 });
      expect(() => tokenPayload('opaque')).toThrow('does not hold a signed token');
      expect(() => tokenPayload(`a.${Buffer.from('[1]').toString('base64url')}.c`)).toThrow('not a JSON object');
      expect(() => tokenPayload(`${part({ alg: 'HS256' })}.${part({ ver: 1 })}`), 'no signature part')
        .toThrow('does not hold a signed token');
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
});
