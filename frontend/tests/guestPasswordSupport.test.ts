import { execFileSync } from 'node:child_process';
import type { APIResponse } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditRowsOfCommand, expectGuestAccess, expectRegenerated, expectRegenerationError, expectSentCommand,
  guestPasswordCopy, guestPasswordRoutes, isRegenerateRequest, regenerateBody, regenerateResultKeys, regenerationAudit,
  regenerationErrors, syntheticNote, userCredentialFingerprint, withoutKey,
} from './browser/guestPasswordSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 45 browser specs trust these helpers to tell a once-only, six-key, correctly nulled command answer from a
// leak or a drift: an answer check that accepted a password on a replay, a SQL reader that returned a note or took any
// text, an error check that ignored the echoed values, or a matcher that also took another staff route would let a real
// defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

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

describe('contract', () => {
  it('names the route by Order id only and keeps the answer keys sorted', () => {
    expect(guestPasswordRoutes.regenerate(orderId)).toBe(`/api/staff/orders/${orderId}/guest-password`);
    expect(guestPasswordRoutes.staffPage(orderId)).toBe(`/staff/orders/${orderId}`);
    expect(regenerateResultKeys).toEqual([...regenerateResultKeys].sort());
    expect(regenerateResultKeys).toHaveLength(6);
  });

  it('holds the exact UI strings', () => {
    expect(guestPasswordCopy.dialogTitle('MW-7K3Q-92XD')).toBe('Regenerate password · MW-7K3Q-92XD');
    expect(guestPasswordCopy.outcomes).toEqual({ VERIFIED: 'Verified', NOT_VERIFIED: 'Not verified · record only' });
    expect(Object.values(guestPasswordCopy.methods)).toEqual([
      'Caller described the ordered products', 'Caller confirmed the delivery address', 'Call-back to the checkout mobile', 'Other',
    ]);
    expect(guestPasswordCopy.validation).toEqual({
      methods: 'Choose how you verified the caller.', note: 'Enter the reason and notes.', outcome: 'Choose the outcome.',
    });
    expect(regenerationErrors.ID_CONFLICT).toBe('This id is already used by a different record.');
  });
});

describe('regenerateBody and withoutKey', () => {
  it('builds a valid body with a fresh lower-case UUID each time and lets overrides replace any key', () => {
    const first = regenerateBody(3);
    const second = regenerateBody(3);
    expect(Object.keys(first).sort()).toEqual(['commandId', 'credentialVersion', 'methods', 'note', 'outcome']);
    expect(first).toMatchObject({ credentialVersion: 3, methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
    expect(first.commandId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(first.commandId).not.toBe(second.commandId);
    expect(regenerateBody(1, { outcome: 'NOT_VERIFIED', extra: 1 })).toMatchObject({ outcome: 'NOT_VERIFIED', extra: 1 });
  });

  it('removes one key without touching the original', () => {
    const body = regenerateBody(1);
    expect(Object.keys(withoutKey(body, 'note')).sort()).toEqual(['commandId', 'credentialVersion', 'methods', 'outcome']);
    expect(body.note).toBe(syntheticNote);
  });
});

describe('expectRegenerated', () => {
  it('accepts a fresh verified answer and returns its password', () => {
    expect(expectRegenerated(answer(), { ...fresh, commandId })).toBe(password);
  });

  it('accepts a replay and a not-verified answer only with a null password, and returns null', () => {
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
  it('accepts the bounded envelope for each code and holds no echoed value', async () => {
    for (const [status, code] of [[400, 'INVALID_REQUEST'], [401, 'AUTHENTICATION_REQUIRED'], [403, 'ACCESS_DENIED'],
      [404, 'NOT_FOUND'], [409, 'STALE_UPDATE'], [409, 'ID_CONFLICT']] as const) {
      await expectRegenerationError(fakeResponse(status, envelope(code, regenerationErrors[code])), status, code, [password]);
    }
  });

  it('refuses a wrong status, code, message, request id, cache header, extra key or an echoed value', async () => {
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
  it('returns the version for a guest Order and null for an account Order', () => {
    expect(expectGuestAccess({ guestAccess: { credentialVersion: 2 } }, 'GUEST', 2)).toBe(2);
    expect(expectGuestAccess({ guestAccess: null }, 'ACCOUNT')).toBeNull();
  });

  it('refuses a missing key, extra keys, bad versions and the wrong kind', () => {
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

  it('counts the audit rows of a command id', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1');
    expect(auditRowsOfCommand(commandId)).toBe(1);
    expect(sqlSent()).toEqual([`SELECT count(*) FROM ${schema}.guest_password_regenerations WHERE id = '${commandId}';`]);
  });

  it('fingerprints the account Customer\'s users row by mobile and refuses an empty answer', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('0123456789abcdef0123456789abcdef').mockReturnValueOnce('');
    expect(userCredentialFingerprint('01711111111')).toBe('0123456789abcdef0123456789abcdef');
    expect(sqlSent()).toEqual([`SELECT md5(string_agg(u::text, '|' ORDER BY u.id)) FROM ${schema}.users u WHERE u.mobile = '01711111111';`]);
    expect(() => userCredentialFingerprint('01711111111')).toThrow('found no User');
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
  });
});
