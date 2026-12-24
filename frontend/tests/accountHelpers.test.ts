import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { test as browserTest, type APIResponse, type Page, type Route } from '@playwright/test';
import {
  closureRoutes, closureStateById, countClosureCalls, microInstant, outboxRowCount,
  removedDataSql, retainedEvidence, retainedEvidenceSql,
} from './browser/accountClosureSupport';
import {
  anyTimeCopy, checkPosts, chipPattern, codePattern, completionPosts, historyKeys, holdNext,
  isRecoveryRoute, looseCopy, loseFirstResponse, overviewKeys, passwordAttemptRow, passwordFingerprint, recordPage,
  recordTablesText, recoveryAuditRows, recoveryCheckRows, storedText, uuidPattern,
  type RecordedCall,
} from './browser/accountRecoverySupport';
import { expectAddressBook, storedAddressState, syntheticAddress, type AddressBook } from './browser/addressSupport';
import { bodyReads, readAnswerCopies, routeLabel } from './browser/bodyReads';
import { profileAccessRowIds } from './browser/adminProfileSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// Unit tests of the account browser helpers: a loose matcher, a lost guard or a comparison that always holds would let a
// defect pass the specs. Each helper has its own top-level describe, so it can be deleted together with the helper.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

describe('accountClosureSupport', () => {
  const schema = 'mw_browser_0123456789ab';
  const userId = '0b8f3c52-5d1e-4c43-9a57-0e8d3a1b6c77';
  const trackingNumber = 'MW-ABCD-2345';

  beforeEach(() => {
    vi.stubEnv(testSchemaVariable, schema);
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '55433');
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  describe('microInstant', () => {
    it('tells two times that differ only in the last microsecond apart and refuses a non-UTC value', () => {
      expect(microInstant('2026-12-16T09:30:00Z')).toBe('2026-12-16T09:30:00.000000Z');
      expect(microInstant('2026-12-16T09:30:00.5Z')).toBe('2026-12-16T09:30:00.500000Z');
      expect(microInstant('2026-12-16T09:30:00.123456Z')).toBe('2026-12-16T09:30:00.123456Z');
      expect(microInstant('2026-12-16T09:30:00.123456789Z')).toBe('2026-12-16T09:30:00.123456Z');
      expect(microInstant('2026-12-16T09:30:00.123456Z')).not.toBe(microInstant('2026-12-16T09:30:00.123457Z'));
      expect(() => microInstant('2026-12-16T09:30:00+06:00')).toThrow();
      expect(() => microInstant('not a time')).toThrow();
    });
  });

  describe('request matchers', () => {
    it('count the closure calls of a page record, leaving a 401 retry out', () => {
      const calls = [
        { method: 'POST', path: closureRoutes.api, status: 200 },
        { method: 'POST', path: closureRoutes.api, status: 401 },
        { method: 'POST', path: closureRoutes.api, status: null },
        { method: 'GET', path: closureRoutes.api, status: 200 },
        { method: 'POST', path: '/api/user/me/orders', status: 200 },
      ];
      expect(countClosureCalls(calls, 'POST')).toBe(2);
      expect(countClosureCalls(calls, 'GET')).toBe(1);
    });
  });

  describe('id-keyed readers (Ticket 47: a completed account has no registered username)', () => {
    it('closureStateById refuses an id that is not a UUID before any SQL runs', () => {
      for (const bad of ['', 'closed:0b8f3c525d1e4c439a570e8d3a1b6c77', `${userId}'; DROP TABLE users; --`,
        'closure.k1a2b3c4', userId.slice(1), `${userId}0`]) {
        expect(() => closureStateById(bad), bad).toThrow(/UUID/);
      }
      expect(execFileSync).not.toHaveBeenCalled();
    });

    it('counts outbox rows, and refuses a non-numeric answer', () => {
      vi.mocked(execFileSync).mockReturnValueOnce('7');
      expect(outboxRowCount()).toBe(7);
      vi.mocked(execFileSync).mockReturnValueOnce('');
      expect(() => outboxRowCount()).toThrow();
    });
  });

  describe('removedData', () => {
    it('names every table completion empties (C4) and tests the pseudonym against the id', () => {
      const sql = removedDataSql(schema, userId);
      for (const table of ['saved_addresses', 'saved_address_changes', 'current_password_attempt_limits', 'cart_lines',
        'cart_merges', 'user_sessions', 'account_recovery_checks']) expect(sql, table).toContain(`${schema}.${table}`);
      expect(sql).toContain("'closed:' || replace(u.id::text, '-', '')");
      expect(sql).toContain("'!closed'");
      expect(sql).toContain('revoked_at IS NULL');
      expect(sql).toContain('code_hash IS NOT NULL');
    });
  });

  describe('retainedEvidence (the C5 fingerprint)', () => {
    it('refuses an empty Order set unless allowEmpty is set, so {} against {} cannot pass', () => {
      vi.mocked(execFileSync).mockReturnValue('{}');
      expect(() => retainedEvidence(userId)).toThrow(/no Order/);
      expect(() => retainedEvidence(userId, { skip: [trackingNumber] })).toThrow(/no Order/);
      expect(retainedEvidence(userId, { allowEmpty: true })).toEqual({});
      vi.mocked(execFileSync).mockReturnValueOnce('');
      expect(() => retainedEvidence(userId)).toThrow(/no Order/);
    });

    it('reads the Orders of the user id with every evidence table and leaves skipped Orders out', () => {
      const sql = retainedEvidenceSql(schema, userId, { skip: [trackingNumber, 'MW-WXYZ-2345'] });
      expect(sql).toContain(`o.customer_user_id = '${userId}'::uuid`);
      for (const table of ['order_lines', 'order_revisions', 'order_revision_lines', 'order_status_changes',
        'order_reviews', 'order_assignments', 'cod_collections', 'refund_requests', 'refunds', 'cancellation_requests',
        'outbox_events']) {
        expect(sql, table).toContain(`${schema}.${table} x`);
      }
      expect(sql).toContain(`NOT IN ('${trackingNumber}', 'MW-WXYZ-2345')`);
      expect(retainedEvidenceSql(schema, userId)).not.toContain('NOT IN');
    });
  });
});

describe('accountRecoverySupport', () => {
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

    it('names only the recovery routes', () => {
      for (const keys of [overviewKeys, historyKeys]) expect(keys).toEqual([...keys].sort());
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
      // A time template matches at any time, but only around the template text.
      const issued = anyTimeCopy((time) => `Issued at ${time}.`);
      expect(issued.test('Issued at 3 Mar 2026, 10:15 am.')).toBe(true);
      expect(issued.test('Issued at .')).toBe(false);
      expect(issued.test('Expires at 10:15.')).toBe(false);
      expect(chipPattern.test('Code issued · expires 6 Dec 2026, 4:30 pm')).toBe(true);
      expect(chipPattern.test('No code issued')).toBe(false);
    });
  });

  describe('SQL readers', () => {
    it('reads both record tables as text in this run\'s schema', () => {
      vi.mocked(execFileSync).mockReturnValueOnce('check-row').mockReturnValueOnce('audit-row');
      expect(recordTablesText()).toBe('check-row\naudit-row');
      expect(sql()).toContain(`FROM ${schema}.account_recovery_checks x`);
      expect(sql(1)).toContain(`FROM ${schema}.security_audit_events x`);
    });

    it('refuses a missing projection or fingerprint', () => {
      vi.mocked(execFileSync).mockReturnValueOnce('{"attempts": 2, "windowStartedAt": "t"}').mockReturnValueOnce('')
        .mockReturnValueOnce('0123456789abcdef0123456789abcdef').mockReturnValueOnce('');
      expect(passwordAttemptRow('synthetic.user')).toEqual({ attempts: 2, windowStartedAt: 't' });
      expect(passwordAttemptRow('synthetic.user')).toBeNull();
      expect(passwordFingerprint('synthetic.user')).toBe('0123456789abcdef0123456789abcdef');
      expect(sql(2)).toContain('SELECT md5(password_hash)');
      expect(() => passwordFingerprint('synthetic.user')).toThrow(/No synthetic User/);
      vi.mocked(execFileSync).mockReturnValue('');
      expect(() => recoveryCheckRows('synthetic.user')).toThrow(/projection/);
      expect(() => recoveryAuditRows('synthetic.user')).toThrow(/projection/);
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
      const annotations: { type: string; description?: string }[] = [];
      vi.spyOn(browserTest, 'info').mockReturnValue({ annotations } as unknown as ReturnType<typeof browserTest.info>);
      const printed = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const mainFrame = { url: () => 'http://127.0.0.1:3115/admin/users/x', parentFrame: () => null };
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
      for (const request of [preflight, site, check, expired, retried, completion, aborted, searched]) {
        page.emit('request', request);
      }

      let finish!: (text: string) => void;
      page.emit('response', stubResponse(check, 200, () => new Promise((resolve) => { finish = resolve; }), 'check-request'));
      page.emit('response', stubResponse(expired, 401, async () => '{"code":"AUTHENTICATION_REQUIRED"}'));
      page.emit('response', stubResponse(retried, 200, () => Promise.reject(new Error('navigated'))));
      page.emit('console', { text: () => 'console line' });
      page.emit('framenavigated', mainFrame);
      page.emit('framenavigated', { url: () => 'http://127.0.0.1:3115/child', parentFrame: () => mainFrame });

      page.emit('requestfailed', aborted);
      const settling = recorder.settled();
      page.emit('response', stubResponse(completion, 204, async () => ''));
      finish('{"recoveryCode":"7KQ2-M9XD-4HTR"}');
      await settling;

      // The body whose read failed was seen by no scan, so using it fails and the run output names its route.
      const [unread] = recorder.calls.splice(2, 1);
      expect({ status: unread.status, path: unread.path }).toEqual({ status: 200, path: checkPath });
      expect(() => unread.text).toThrow('The response body of GET /api/admin/users/{…}/account-recovery (200) was not read');
      expect(annotations).toEqual([
        { type: 'response body not read', description: 'GET /api/admin/users/{…}/account-recovery (200)' },
        { type: 'request not answered', description: 'POST /api/admin/users/{…}/account-recovery' },
        { type: 'request not answered', description: 'GET /api/products' }]);
      expect(printed.mock.calls).toEqual([['Response body not read: GET /api/admin/users/{…}/account-recovery (200)'],
        ['Request not answered: POST /api/admin/users/{…}/account-recovery'], ['Request not answered: GET /api/products']]);

      // A request without an answer fails a scan by name, until the test says that it left it unanswered on purpose.
      const scan = () => recorder.calls.map((call) => call.text).join();
      expect(scan).toThrow('POST /api/admin/users/{…}/account-recovery was not answered');
      recorder.unanswered('POST /api/admin/users/{…}/account-recovery');
      expect(scan).toThrow('GET /api/products was not answered');
      recorder.unanswered('GET /api/products');
      expect(scan).not.toThrow();
      expect(() => recorder.unanswered('GET /api/products')).toThrow('0 requests to GET /api/products were left without an answer, not 1');

      expect(recorder.calls).toEqual([
        { method: 'POST', path: checkPath, query: '', status: 200, requestId: 'check-request', requestBody: { commandId: id },
          text: '{"recoveryCode":"7KQ2-M9XD-4HTR"}' },
        { method: 'GET', path: checkPath, query: '', status: 401, requestId: 'request-1',
          text: '{"code":"AUTHENTICATION_REQUIRED"}' },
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
    const call = (method: string, path: string, status: number | null): RecordedCall =>
      ({ method, path, query: '', status, requestId: null, text: '' });
    const calls = [
      call('POST', checkPath, 401), call('POST', checkPath, 200), call('GET', checkPath, 200),
      call('POST', otherPath, 200), call('POST', checkPath, 200),
      call('POST', completionPath, 401), call('POST', completionPath, 400), call('POST', completionPath, null),
    ];

    it('keeps check and completion POSTs, leaving 401s out, and filters checks by User', () => {
      expect(checkPosts(calls).map((entry) => entry.path)).toEqual([checkPath, otherPath, checkPath]);
      expect(checkPosts(calls, userId)).toHaveLength(2);
      expect(completionPosts(calls).map((entry) => entry.status)).toEqual([400, null]);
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
    it('holds the next match until released (fail false)', async () => {
      const { page, handle } = routedPage();
      const release = await holdNext(page, isCompletion);
      const held = stubRoute(stubRequest('POST', completionUrl));
      const handled = handle(held);
      await Promise.resolve();
      expect(held.continue).not.toHaveBeenCalled();
      expect(held.abort).not.toHaveBeenCalled();
      release(false);
      await handled;
      expect(held.continue).toHaveBeenCalledTimes(1);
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
});

describe('addressSupport', () => {
  const schema = 'mw_browser_123456abcdef';

  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  function responseWithText(value: unknown, field?: 'label' | 'recipientName' | 'addressLine' | 'city'): APIResponse {
    const book = { accountState: 'ACTIVE', limit: 3,
      changeAllowance: { perWeek: 5, perMonth: 10, remainingThisWeek: 4, remainingThisMonth: 9 },
      items: [{ ...syntheticAddress(),
        ...(field ? { [field]: value } : { label: value, recipientName: value, addressLine: value, city: value }),
        isDefault: true, version: 0 }] } as AddressBook;
    return { status: () => 200, headers: () => ({ 'cache-control': 'no-store', 'x-request-id': 'synthetic-request-id' }),
      json: async () => book } as unknown as APIResponse;
  }

  it('expectAddressBook accepts null labels and Java-preserved spacing characters', async () => {
    for (const value of ['\u00a0', '\ufeff', '\u00a0Text\u00a0', '\ufeffText\ufeff']) {
      const book = await expectAddressBook(responseWithText(value));
      expect(book.items[0], JSON.stringify(value))
        .toMatchObject({ label: value, recipientName: value, addressLine: value, city: value });
    }
    expect((await expectAddressBook(responseWithText(null, 'label'))).items[0].label).toBeNull();
    expect((await expectAddressBook(responseWithText('Two Spaces'))).items[0].label).toBe('Two Spaces');
  });

  it('expectAddressBook refuses an empty, missing, untrimmed, double-spaced or control-character field', async () => {
    await expectAddressBook(responseWithText('Text', 'addressLine'));
    for (const [what, field, value] of [
      ['an empty name', 'recipientName', ''],
      ['a missing city', 'city', null],
      ['a leading space', 'addressLine', ' Text'],
      ['a trailing space', 'addressLine', 'Text '],
      ['a double space', 'addressLine', 'Two  Spaces'],
      ['U+0000', 'addressLine', 'Forbidden\u0000Text'],
      ['U+0085', 'addressLine', 'Forbidden\u0085Text'],
      ['U+2028', 'addressLine', 'Forbidden\u2028Text'],
      ['U+2029', 'addressLine', 'Forbidden\u2029Text'],
      ['an empty label', 'label', ''],
    ] as const) {
      await expect(expectAddressBook(responseWithText(value, field)), what).rejects.toThrow();
    }
  });

  describe('guarded address database readers', () => {
    it('preserves every own address/change column, including identity and timestamps', () => {
      const psql = vi.mocked(execFileSync);
      vi.stubEnv(testSchemaVariable, schema);
      const state = { addresses: [{ id: 'address-id', user_id: 'user-id', version: 1,
        created_at: '2030-01-16T06:00:00+00:00', updated_at: '2030-01-16T06:01:00+00:00' }],
      changes: [{ id: 'change-id', user_id: 'user-id', changed_at: '2030-01-16T06:00:00+00:00' }] };
      psql.mockReturnValueOnce(JSON.stringify(state)).mockReturnValueOnce('{"addresses":[],"changes":[]}');
      expect(storedAddressState('synthetic.user')).toEqual(state);
      expect(storedAddressState('synthetic.user')).toEqual({ addresses: [], changes: [] });
      const options = psql.mock.calls[0][2] as { input: string };
      for (const [table, alias, order] of [['saved_addresses', 'a', 'created_at'],
        ['saved_address_changes', 'c', 'changed_at']]) {
        expect(options.input).toContain(`${schema}.${table} ${alias}`);
        expect(options.input).toContain(`to_jsonb(${alias}) ORDER BY ${alias}.${order}, ${alias}.id`);
        expect(options.input).toContain(`u.id = ${alias}.user_id`);
      }
      expect(options.input.match(/WHERE u.username = 'synthetic.user'/g)).toHaveLength(2);
    });
  });
});

describe('adminProfileSupport', () => {
  const schema = 'mw_browser_123456abcdef';
  const id = '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';

  beforeEach(() => {
    vi.stubEnv(testSchemaVariable, schema);
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '55433');
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  describe('Admin profile helper refusal guards', () => {
    it('refuses non-UUID audit/subject ids "x\' OR true--" before SQL', () => {
      // The second value checks the end of the pattern: SQL after a valid UUID.
      for (const value of ["x' OR true--", `${id};DROP`]) {
        expect(() => profileAccessRowIds(value), value).toThrow(/UUID/);
      }
      expect(execFileSync).not.toHaveBeenCalled();
    });
  });
});

describe('bodyReads', () => {
  const never = new Promise<string>(() => undefined);
  const call = { method: 'GET', path: '/api/orders/0190f3a2-0000-7000-8000-000000000001' };
  const label = 'GET /api/orders/{…}';
  const navigate = (page: EventEmitter, parent: unknown = null) => page.emit('framenavigated', { parentFrame: () => parent });
  const recorder = () => {
    const page = new EventEmitter();
    const reported: string[] = [];
    return { page, reported, entry: { text: '' }, reads: bodyReads(page as unknown as Page, (line) => { reported.push(line); }) };
  };
  const isSettled = async (settled: Promise<void>, ms: number) => {
    let done = false;
    void settled.then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(ms);
    return done;
  };
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('never gives up on a body of the current page, also after a child frame has navigated', async () => {
    const { page, reported, entry, reads } = recorder();
    navigate(page);
    let finish: (text: string) => void = () => undefined;
    reads.add(entry, 'text', new Promise<string>((resolve) => { finish = resolve; }), call);
    navigate(page, {});
    const settled = reads.settled();
    expect(await isSettled(settled, 3_600_000), 'the test times out instead').toBe(false);
    expect(reported).toEqual([]);
    finish('body');
    expect(await isSettled(settled, 0)).toBe(true);
    expect(entry.text).toBe('body');
  });

  it('gives up on a body the page has left only after five seconds, and reports its method and masked path', async () => {
    const { page, reported, entry, reads } = recorder();
    const read = { text: '' };
    reads.add(entry, 'text', never, { method: 'GET', path: `${call.path}?q=private` });
    reads.add(read, 'text', Promise.resolve('complete'), call);
    navigate(page);
    const settled = reads.settled();
    expect(await isSettled(settled, 4_999)).toBe(false);
    expect(reported).toEqual([]);
    expect(await isSettled(settled, 1)).toBe(true);
    expect(reported, 'only the unread one').toEqual([label]);
    expect(read.text, 'a complete body is kept after the page has moved on').toBe('complete');
  });

  it.each([
    ['was given up on', () => never],
    ['could not be read', () => Promise.reject<string>(new Error('navigated'))],
  ])('fails a scan over the answers when a body %s', async (_why, body) => {
    const { page, reported, entry, reads } = recorder();
    reads.add(entry, 'text', body(), call);
    navigate(page);
    expect(await isSettled(reads.settled(), 5_000)).toBe(true);
    const scan = () => [{ text: 'clean' }, entry].some((answer) => answer.text.includes('private'));
    expect(scan).toThrow(`The response body of ${label} was not read`);
    expect(() => JSON.stringify(entry)).toThrow('was not read');
    expect(reported).toEqual([label]);
  });

  it('waits for a request under way, two seconds at most, and refuses its entry until the body is read', async () => {
    const { page, reported, entry, reads } = recorder();
    const lost = { text: '' };
    const [answered, unanswered] = [{ url: () => `http://api.test${call.path}` }, { url: () => `http://api.test${call.path}` }];
    const scan = () => entry.text.includes('private');
    page.emit('request', answered);
    reads.sent(entry, 'text', call);
    const settled = reads.settled();
    expect(await isSettled(settled, 1_000), 'the answer is still to come').toBe(false);
    let finish: (text: string) => void = () => undefined;
    page.emit('response', { request: () => answered });
    reads.add(entry, 'text', new Promise<string>((resolve) => { finish = resolve; }), call);
    expect(await isSettled(settled, 1_000), 'the body is still to come').toBe(false);
    expect(scan).toThrow(`${label} was not answered, or its body is not read yet`);
    finish('private');
    expect(await isSettled(settled, 25)).toBe(true);
    expect(scan()).toBe(true);

    page.emit('request', unanswered);
    reads.sent(lost, 'text', call);
    const givenUp = reads.settled();
    expect(await isSettled(givenUp, 1_950)).toBe(false);
    expect(reported).toEqual([]);
    expect(await isSettled(givenUp, 75)).toBe(true);
    expect(reported).toEqual([label]);
    expect(() => lost.text).toThrow('was not answered');

    reads.unanswered(label);
    expect(lost.text).toBe('');
    reads.add(lost, 'text', Promise.resolve('late'), call);
    expect(() => lost.text, 'answered after all').toThrow('its body is not read yet');
    expect(await isSettled(reads.settled(), 2_000)).toBe(true);
    expect(lost.text).toBe('late');
  });

  it.each(['goto', 'reload', 'goBack', 'goForward'] as const)('reads the answers before %s leaves the page', async (leave) => {
    const steps: string[] = [];
    const page = Object.assign(new EventEmitter(), {
      [leave]: async (...args: unknown[]) => { steps.push(`left ${args.join()}`); navigate(page); return 'answer'; },
    });
    const reads = bodyReads(page as unknown as Page, (line) => { steps.push(line); });
    const request = { url: () => `http://api.test${call.path}` };
    const entry = { text: '' };
    page.emit('request', request);
    const left = (page as unknown as Record<string, (path: string) => Promise<string>>)[leave]('/next');
    await vi.advanceTimersByTimeAsync(500);
    expect(steps, 'an answer is still to come').toEqual([]);
    let finish: (text: string) => void = () => undefined;
    page.emit('response', { request: () => request });
    reads.add(entry, 'text', new Promise<string>((resolve) => { finish = resolve; }), call);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(steps, 'the body is still to come').toEqual([]);
    finish('body');
    await vi.advanceTimersByTimeAsync(200);
    expect(steps, 'the next request of the page may still start').toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await left).toBe('answer');
    expect(steps).toEqual(['left /next']);
    expect(entry.text).toBe('body');
  });

  it('leaves the page after two seconds when a request is never answered', async () => {
    let left = false;
    const page = Object.assign(new EventEmitter(), { reload: async () => { left = true; return null; } });
    bodyReads(page as unknown as Page);
    page.emit('request', { url: () => `http://api.test${call.path}` });
    void page.reload();
    await vi.advanceTimersByTimeAsync(1_975);
    expect(left).toBe(false);
    await vi.advanceTimersByTimeAsync(50);
    expect(left).toBe(true);
  });

  it('reads a copy of each API answer in the page, once, and gives the app the answer itself', async () => {
    const answers = new Map(['/api/user/me', '/other'].map((path) => {
      const answer = new Response('{"code":"AUTHENTICATION_REQUIRED"}', { status: 401 });
      Object.defineProperty(answer, 'url', { value: `http://api.test${path}` });
      return [path, { answer, clone: vi.spyOn(answer, 'clone') }];
    }));
    const view = { fetch: vi.fn(async (path: string) => answers.get(path)!.answer) };
    const real = view.fetch;
    vi.stubGlobal('window', view);
    try {
      readAnswerCopies();
      readAnswerCopies();
      for (const [path, { answer, clone }] of answers) {
        expect(await view.fetch(path)).toBe(answer);
        expect(answer.bodyUsed, 'the app can still read it').toBe(false);
        expect(clone).toHaveBeenCalledTimes(path.startsWith('/api/') ? 1 : 0);
      }
      const copy = answers.get('/api/user/me')!.clone.mock.results[0].value as Response;
      expect(copy.bodyUsed, 'the copy is read').toBe(true);
      expect(real).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('installs the copy reader before a new document is opened', async () => {
    const steps: string[] = [];
    let installed: () => void = () => undefined;
    const page = Object.assign(new EventEmitter(), {
      addInitScript: (script: unknown) => { steps.push(`installs ${script === readAnswerCopies}`); return new Promise<void>((resolve) => { installed = resolve; }); },
      goto: async () => { steps.push('left'); return null; },
    });
    bodyReads(page as unknown as Page);
    void page.goto();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(steps).toEqual(['installs true']);
    installed();
    await vi.advanceTimersByTimeAsync(0);
    expect(steps).toEqual(['installs true', 'left']);
  });

  it('masks ids and tracking numbers in a route and drops the query', () => {
    expect(routeLabel('POST', '/api/guest/orders/MW-ABCD-EFGH/cancel?token=x')).toBe('POST /api/guest/orders/{…}/cancel');
    expect(routeLabel('GET', '/api/staff/orders')).toBe('GET /api/staff/orders');
  });
});
