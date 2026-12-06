import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIRequestContext, Page, Route } from '@playwright/test';
import type { ApiSession } from './browser/apiSession';
import {
  anyTimeCopy, checkPosts, checkResultKeys, chipPattern, codePattern, completeRecovery, completionPosts, expireLiveCode,
  historyKeys, holdNext, isRecoveryRoute, lastIssuedCode, liveCode, looseCopy, loseFirstResponse, newPassword,
  otherCode, overviewKeys, passwordAttemptRow, passwordFingerprint, recordCheck, recordPage, recordTablesText,
  recoveryAuditRows, recoveryCheckRows, recoveryCheckRowsById, recoveryOverview, storedText, uuidPattern,
  type RecordedCall,
} from './browser/accountRecoverySupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_123456abcdef';
const id = '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
const userId = '0b6e2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
const sql = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('contract constants', () => {
  it('accepts only displayed Crockford codes', () => {
    expect(codePattern.test('7KQ2-M9XD-4HTR')).toBe(true);
    for (const code of ['7kq2-m9xd-4htr', '7KQ2M9XD4HTR', '7KQ2-M9XD-4HT', '7KQ2-M9XD-4HTRX', 'UKQ2-M9XD-4HTR',
      'IKQ2-M9XD-4HTR', 'LKQ2-M9XD-4HTR', 'OKQ2-M9XD-4HTR', ' 7KQ2-M9XD-4HTR']) {
      expect(codePattern.test(code), code).toBe(false);
    }
  });

  it('keeps the key lists sorted and names only the recovery routes', () => {
    for (const keys of [checkResultKeys, overviewKeys, historyKeys]) expect(keys).toEqual([...keys].sort());
    expect(isRecoveryRoute(`/api/admin/users/${userId}/account-recovery`)).toBe(true);
    expect(isRecoveryRoute('/api/auth/account-recovery/complete')).toBe(true);
    expect(isRecoveryRoute(`/api/admin/users/${userId}`)).toBe(false);
    expect(isRecoveryRoute(`/api/admin/users/${userId}/profile`)).toBe(false);
    expect(uuidPattern.test(id)).toBe(true);
    expect(uuidPattern.test(`${id}0`)).toBe(false);
  });
});

describe('copy and value helpers', () => {
  it('matches copy inside longer text with either apostrophe', () => {
    const couldnt = looseCopy("Couldn't confirm.");
    expect(couldnt.test("Outcome: Couldn't confirm. Done")).toBe(true);
    expect(couldnt.test('Outcome: Couldn\u2019t confirm.')).toBe(true);
    expect(couldnt.test('Could not confirm.')).toBe(false);
    expect(looseCopy('a.b (c)').test('xa.b (c)y')).toBe(true);
    expect(looseCopy('a.b (c)').test('axb (c)')).toBe(false);
  });

  it('matches a time template at any time, but only around the template text', () => {
    const issued = anyTimeCopy((time) => `Issued at ${time}.`);
    expect(issued.test('Issued at 3 Mar 2026, 10:15 am.')).toBe(true);
    expect(issued.test('Issued at .')).toBe(false);
    expect(issued.test('Expires at 10:15.')).toBe(false);
    expect(chipPattern.test('Code issued · expires 6 Dec 2026, 4:30 pm')).toBe(true);
    expect(chipPattern.test('No code issued')).toBe(false);
  });

  it('makes well-formed codes other than the given one, and passwords inside the length rule', () => {
    const code = '7KQ2-M9XD-4HTR';
    for (let index = 0; index < 50; index++) {
      const other = otherCode(code);
      expect(codePattern.test(other)).toBe(true);
      expect(other === code).toBe(false);
    }
    const password = newPassword();
    expect(password.length >= 6 && password.length <= 30).toBe(true);
    expect(newPassword() === password).toBe(false);
  });
});

describe('API wrappers', () => {
  it('sends exactly the check keys, with a new commandId unless one is given', async () => {
    const call = vi.fn().mockResolvedValue('answer');
    const admin = { call } as unknown as ApiSession;
    await recordCheck(admin, userId, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: 'secret' });
    await recordCheck(admin, userId, { method: 'IN_PERSON', outcome: 'NOT_VERIFIED', password: 'secret', commandId: id });
    expect(call.mock.calls[0][0]).toBe('POST');
    expect(call.mock.calls[0][1]).toBe(`/api/admin/users/${userId}/account-recovery`);
    const first = call.mock.calls[0][2].data as Record<string, string>;
    expect(Object.keys(first).sort()).toEqual(['commandId', 'method', 'outcome', 'password']);
    expect(first.commandId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(call.mock.calls[1][2].data).toEqual({ commandId: id, method: 'IN_PERSON', outcome: 'NOT_VERIFIED', password: 'secret' });
    await recoveryOverview(admin, userId);
    expect(call.mock.calls[2]).toEqual(['GET', `/api/admin/users/${userId}/account-recovery`]);
  });

  it('completes anonymously with exactly the three fields', async () => {
    const post = vi.fn().mockResolvedValue('answer');
    await completeRecovery({ post } as unknown as APIRequestContext,
      { username: 'synthetic.user', recoveryCode: '7KQ2-M9XD-4HTR', newPassword: 'new-secret' });
    expect(post).toHaveBeenCalledWith(`${apiUrl}/api/auth/account-recovery/complete`,
      { data: { username: 'synthetic.user', recoveryCode: '7KQ2-M9XD-4HTR', newPassword: 'new-secret' } });
  });
});

describe('SQL readers', () => {
  const row = { checkId: id, outcome: 'VERIFIED', method: 'VIDEO_CALL', actor: 'admin.one', target: null,
    requestId: 'request-1', completedAt: null, codeHashIsNull: false };

  it('reads check rows by target username or by captured id', () => {
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify([row]));
    expect(recoveryCheckRows('synthetic.user')).toEqual([row]);
    expect(sql()).toContain(`${schema}.account_recovery_checks c`);
    expect(sql()).toContain("WHERE t.username = 'synthetic.user'");
    expect(sql()).toContain("'codeHashIsNull', c.code_hash IS NULL");
    expect(sql()).toContain('ORDER BY c.occurred_at, c.id');
    expect(recoveryCheckRowsById([id])).toEqual([row]);
    expect(sql(1)).toContain(`WHERE c.id IN ('${id}'::uuid)`);
    expect(recoveryCheckRowsById([])).toEqual([]);
    expect(execFileSync).toHaveBeenCalledTimes(2);
  });

  it('reads the live code, or null when there is none', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('{"expiresInMs": 1799000, "wrongCodes": 1}').mockReturnValueOnce('');
    expect(liveCode('synthetic.user')).toEqual({ expiresInMs: 1799000, wrongCodes: 1 });
    expect(sql()).toContain("t.username = 'synthetic.user' AND c.code_hash IS NOT NULL");
    expect(liveCode('synthetic.user')).toBeNull();
  });

  it('expires the live code inside the verified-row constraint, and refuses when there is none', () => {
    vi.mocked(execFileSync).mockReturnValueOnce(id).mockReturnValueOnce('');
    expireLiveCode('synthetic.user');
    expect(sql()).toContain("SET occurred_at = now() - interval '31 minutes', code_expires_at = now() - interval '1 minute'");
    expect(sql()).toContain('c.code_hash IS NOT NULL');
    expect(() => expireLiveCode('synthetic.user')).toThrow(/No live recovery code/);
  });

  it('reads only the recovery and current-password audit rows of the subject', () => {
    vi.mocked(execFileSync).mockReturnValue('[]');
    expect(recoveryAuditRows('synthetic.user')).toEqual([]);
    expect(sql()).toContain(`${schema}.security_audit_events e`);
    expect(sql()).toContain("('ACCOUNT_RECOVERY_CODE_FAILED', 'ACCOUNT_RECOVERY_COMPLETED', 'CURRENT_PASSWORD_FAILED')");
  });

  it('reads the attempt row and a password fingerprint without returning the verifier', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('{"attempts": 2, "windowStartedAt": "t"}').mockReturnValueOnce('')
      .mockReturnValueOnce('0123456789abcdef0123456789abcdef').mockReturnValueOnce('');
    expect(passwordAttemptRow('synthetic.user')).toEqual({ attempts: 2, windowStartedAt: 't' });
    expect(passwordAttemptRow('synthetic.user')).toBeNull();
    expect(passwordFingerprint('synthetic.user')).toBe('0123456789abcdef0123456789abcdef');
    expect(sql(2)).toContain('SELECT md5(password_hash)');
    expect(() => passwordFingerprint('synthetic.user')).toThrow(/No synthetic User/);
  });

  it('reads both record tables as text in this run\'s schema', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('check-row').mockReturnValueOnce('audit-row');
    expect(recordTablesText()).toBe('check-row\naudit-row');
    expect(sql()).toContain(`FROM ${schema}.account_recovery_checks x`);
    expect(sql(1)).toContain(`FROM ${schema}.security_audit_events x`);
  });

  it('refuses a missing projection', () => {
    vi.mocked(execFileSync).mockReturnValue('');
    expect(() => recoveryCheckRows('synthetic.user')).toThrow(/projection/);
    expect(() => recoveryAuditRows('synthetic.user')).toThrow(/projection/);
  });

  it.each(['', 'public', 'mw_browser_123456abcdef;DROP'])('refuses unsafe schema %j before SQL', (value) => {
    vi.stubEnv(testSchemaVariable, value);
    for (const read of [recoveryCheckRows, liveCode, expireLiveCode, recoveryAuditRows, passwordAttemptRow,
      passwordFingerprint]) expect(() => read('synthetic.user')).toThrow(/schema/);
    expect(() => recoveryCheckRowsById([id])).toThrow(/schema/);
    expect(() => recordTablesText()).toThrow(/schema/);
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it.each(["x' OR true--", 'ab', 'Name'])('refuses username %j before SQL', (value) => {
    for (const read of [recoveryCheckRows, liveCode, expireLiveCode, recoveryAuditRows, passwordAttemptRow,
      passwordFingerprint]) expect(() => read(value)).toThrow(/synthetic usernames/);
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('refuses non-UUID check ids before SQL', () => {
    expect(() => recoveryCheckRowsById([id, "x' OR true--"])).toThrow(/UUID/);
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

type StubRequest = { url: () => string; method: () => string; postData: () => string | null };

function stubRequest(method: string, url: string, postData: string | null = null): StubRequest {
  return { url: () => url, method: () => method, postData: () => postData };
}

function stubResponse(request: StubRequest, status: number, text: () => Promise<string>, requestId = 'request-1') {
  return { request: () => request, status: () => status, headers: () => ({ 'x-request-id': requestId }), text };
}

describe('recordPage', () => {
  it('records API calls, console messages and main-frame URLs, and settles pending body reads', async () => {
    const mainFrame = { url: () => 'http://127.0.0.1:3115/admin/users/x' };
    const page = Object.assign(new EventEmitter(), { mainFrame: () => mainFrame });
    const recorder = recordPage(page as unknown as Page);
    const checkPath = `/api/admin/users/${userId}/account-recovery`;

    const preflight = stubRequest('OPTIONS', `${apiUrl}${checkPath}`);
    const site = stubRequest('GET', 'http://127.0.0.1:3115/api/other');
    const searched = stubRequest('GET', `${apiUrl}/api/products?q=term`);
    const check = stubRequest('POST', `${apiUrl}${checkPath}`,
      JSON.stringify({ commandId: id, method: 'VIDEO_CALL', outcome: 'VERIFIED', password: 'admin-secret' }));
    const expired = stubRequest('GET', `${apiUrl}${checkPath}`);
    const retried = stubRequest('GET', `${apiUrl}${checkPath}`);
    const completion = stubRequest('POST', `${apiUrl}/api/auth/account-recovery/complete`,
      JSON.stringify({ username: 'u', recoveryCode: 'c', newPassword: 'p', commandId: id }));
    const aborted = stubRequest('POST', `${apiUrl}${checkPath}`, 'not json');
    for (const request of [preflight, site, check, expired, retried, completion, aborted, searched]) page.emit('request', request);

    let finish!: (text: string) => void;
    page.emit('response', stubResponse(check, 200, () => new Promise((resolve) => { finish = resolve; }), 'check-request'));
    page.emit('response', stubResponse(expired, 401, async () => '{"code":"AUTHENTICATION_REQUIRED"}'));
    page.emit('response', stubResponse(retried, 200, () => Promise.reject(new Error('navigated'))));
    page.emit('console', { text: () => 'console line' });
    page.emit('framenavigated', mainFrame);
    page.emit('framenavigated', { url: () => 'http://127.0.0.1:3115/child' });

    const settling = recorder.settled();
    page.emit('response', stubResponse(completion, 204, async () => ''));
    finish('{"recoveryCode":"7KQ2-M9XD-4HTR"}');
    await settling;

    expect(recorder.calls).toEqual([
      { method: 'POST', path: checkPath, query: '', status: 200, requestId: 'check-request', requestBody: { commandId: id },
        text: '{"recoveryCode":"7KQ2-M9XD-4HTR"}' },
      { method: 'GET', path: checkPath, query: '', status: 401, requestId: 'request-1',
        text: '{"code":"AUTHENTICATION_REQUIRED"}' },
      { method: 'GET', path: checkPath, query: '', status: 200, requestId: 'request-1', text: '' },
      { method: 'POST', path: '/api/auth/account-recovery/complete', query: '', status: 204, requestId: 'request-1',
        text: '' },
      { method: 'POST', path: checkPath, query: '', status: null, requestId: null, text: '' },
      { method: 'GET', path: '/api/products', query: '?q=term', status: null, requestId: null, text: '' },
    ]);
    expect(JSON.stringify(recorder.calls)).not.toContain('admin-secret');
    expect(recorder.console).toEqual(['console line']);
    expect(recorder.urls).toEqual(['http://127.0.0.1:3115/admin/users/x']);
  });
});

describe('recorded call filters', () => {
  const checkPath = `/api/admin/users/${userId}/account-recovery`;
  const otherPath = `/api/admin/users/${id}/account-recovery`;
  const completionPath = '/api/auth/account-recovery/complete';
  const call = (method: string, path: string, status: number | null, text = ''): RecordedCall =>
    ({ method, path, query: '', status, requestId: null, text });
  const issued = (code: string | null) => JSON.stringify({ recoveryCode: code });
  const calls = [
    call('POST', checkPath, 401), call('POST', checkPath, 200, issued('7KQ2-M9XD-4HTR')), call('GET', checkPath, 200),
    call('POST', otherPath, 200, issued('AAAA-BBBB-CCCC')), call('POST', checkPath, 200, issued(null)),
    call('POST', completionPath, 401), call('POST', completionPath, 400), call('POST', completionPath, null),
  ];

  it('keeps check and completion POSTs, leaving 401s out, and filters checks by User', () => {
    expect(checkPosts(calls).map((entry) => entry.path)).toEqual([checkPath, otherPath, checkPath]);
    expect(checkPosts(calls, userId)).toHaveLength(2);
    expect(completionPosts(calls).map((entry) => entry.status)).toEqual([400, null]);
  });

  it('returns the newest issued code, per User, and refuses when none was issued', () => {
    expect(lastIssuedCode(calls) === 'AAAA-BBBB-CCCC').toBe(true);
    expect(lastIssuedCode(calls, userId) === '7KQ2-M9XD-4HTR').toBe(true);
    expect(() => lastIssuedCode([call('POST', checkPath, 200, issued(null))])).toThrow(/issued a code/);
  });
});

type StubRoute = {
  request: () => StubRequest;
  fetch: ReturnType<typeof vi.fn>;
  fulfill: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
  continue: ReturnType<typeof vi.fn>;
  fallback: ReturnType<typeof vi.fn>;
};

function stubRoute(request: StubRequest, status = 200, text = 'body'): StubRoute {
  return { request: () => request, fetch: vi.fn().mockResolvedValue({ status: () => status, text: async () => text }),
    fulfill: vi.fn(), abort: vi.fn(), continue: vi.fn(), fallback: vi.fn() };
}

function routedPage() {
  const handlers: ((route: Route) => Promise<void>)[] = [];
  const page = { route: vi.fn(async (_url: unknown, handler: (route: Route) => Promise<void>) => { handlers.push(handler); }) };
  return { page: page as unknown as Page, handle: (route: StubRoute) => handlers[0](route as unknown as Route) };
}

const isCompletion = (url: URL, method: string) => method === 'POST' && url.pathname === '/api/auth/account-recovery/complete';
const completionUrl = `${apiUrl}/api/auth/account-recovery/complete`;

describe('loseFirstResponse', () => {
  it('passes a 401 through, loses the first other answer, delivers later ones and keeps the server answers', async () => {
    const { page, handle } = routedPage();
    const answers = await loseFirstResponse(page, isCompletion);

    const preflight = stubRoute(stubRequest('OPTIONS', completionUrl));
    const other = stubRoute(stubRequest('GET', completionUrl));
    await handle(preflight);
    await handle(other);
    expect(preflight.fallback).toHaveBeenCalled();
    expect(other.fallback).toHaveBeenCalled();
    expect(preflight.fetch).not.toHaveBeenCalled();

    const unauthorized = stubRoute(stubRequest('POST', completionUrl), 401);
    await handle(unauthorized);
    expect(unauthorized.fulfill).toHaveBeenCalledWith({ response: await unauthorized.fetch.mock.results[0].value });
    expect(unauthorized.abort).not.toHaveBeenCalled();

    const first = stubRoute(stubRequest('POST', completionUrl), 204, '');
    const second = stubRoute(stubRequest('POST', completionUrl), 400, '{"code":"RECOVERY_CODE_INVALID"}');
    await handle(first);
    await handle(second);
    expect(first.abort).toHaveBeenCalledWith('failed');
    expect(first.fulfill).not.toHaveBeenCalled();
    expect(second.fulfill).toHaveBeenCalled();
    expect(second.abort).not.toHaveBeenCalled();
    expect(answers).toEqual([{ status: 204, text: '' }, { status: 400, text: '{"code":"RECOVERY_CODE_INVALID"}' }]);
  });
});

describe('holdNext', () => {
  it.each([[false, 'continue'], [true, 'abort']] as const)('holds the next match until released (fail %s)', async (fail, action) => {
    const { page, handle } = routedPage();
    const release = await holdNext(page, isCompletion);
    const held = stubRoute(stubRequest('POST', completionUrl));
    const handled = handle(held);
    await Promise.resolve();
    expect(held.continue).not.toHaveBeenCalled();
    expect(held.abort).not.toHaveBeenCalled();
    release(fail);
    await handled;
    expect(held[action]).toHaveBeenCalledTimes(1);
    const later = stubRoute(stubRequest('POST', completionUrl));
    await handle(later);
    expect(later.fallback).toHaveBeenCalled();
  });
});

describe('storedText', () => {
  it('joins web storage entries and cookies', async () => {
    const page = {
      evaluate: vi.fn().mockResolvedValue(['theme=dark', 'draft=value']),
      context: () => ({ cookies: async () => [{ name: 'MW_REFRESH', value: 'cookie-value' }] }),
    };
    expect(await storedText(page as unknown as Page)).toBe('theme=dark\ndraft=value\nMW_REFRESH=cookie-value');
  });
});
