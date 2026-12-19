import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditCount, closureBody, closureBodyLimit, closureCopyKeys, closureErrorKeys, closureRoutes, closureState,
  closureViewKeys, countClosureCalls, currentPasswordMaxLength, isClosureRead, isClosureRequest, microInstant,
  missingCopyKeys,
} from './browser/accountClosureSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// U-T1 (Ticket 46 e2e plan section 5): the Ticket 46 specs trust these helpers to read the right copy, to send the exact
// body, to compare request times at microsecond precision, to refuse an unsafe username before it reaches SQL and to match
// only the two closure requests. A loose matcher or a timestamp comparison that ignored the fraction would let a defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const username = 'closure.k1a2b3c4';

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('copy', () => {
  it('lists every namespace the helpers read', () => {
    expect(Object.keys(closureCopyKeys)).toEqual(['account', 'closure', 'errors', 'cart', 'checkout', 'profile', 'addresses',
      'adminProfiles']);
  });

  it('finds every messages/en.json key (red until the Ticket 46 copy exists)', () => {
    expect(missingCopyKeys()).toEqual([]);
  });
});

describe('contract', () => {
  it('names the route, the page and the pages that read closing', () => {
    expect(closureRoutes.api).toBe('/api/user/me/closure');
    expect(closureRoutes.page).toBe('/account/closure');
    expect(closureRoutes.orders).toBe('/account/orders');
  });

  it('sends exactly the one-key body and holds the bounds of the plan', () => {
    expect(Object.keys(closureBody('x'))).toEqual(['currentPassword']);
    expect(closureBody('secret')).toEqual({ currentPassword: 'secret' });
    expect(currentPasswordMaxLength).toBe(128);
    expect(closureBodyLimit).toBe(16 * 1024);
  });

  it('keeps the view and error key sets sorted and exact', () => {
    expect(closureViewKeys).toEqual(['openItems', 'requestedAt', 'state']);
    expect(closureErrorKeys).toEqual(['code', 'message', 'requestId']);
  });
});

describe('microInstant', () => {
  it('pads and trims every fraction to six digits so Java and PostgreSQL times compare', () => {
    expect(microInstant('2026-12-16T09:30:00Z')).toBe('2026-12-16T09:30:00.000000Z');
    expect(microInstant('2026-12-16T09:30:00.5Z')).toBe('2026-12-16T09:30:00.500000Z');
    expect(microInstant('2026-12-16T09:30:00.123456Z')).toBe('2026-12-16T09:30:00.123456Z');
    expect(microInstant('2026-12-16T09:30:00.123456789Z')).toBe('2026-12-16T09:30:00.123456Z');
  });

  it('tells two times that differ only in the last microsecond apart and refuses a non-UTC value', () => {
    expect(microInstant('2026-12-16T09:30:00.123456Z')).not.toBe(microInstant('2026-12-16T09:30:00.123457Z'));
    expect(() => microInstant('2026-12-16T09:30:00+06:00')).toThrow();
    expect(() => microInstant('not a time')).toThrow();
  });
});

describe('SQL readers', () => {
  it('refuse a username that is not synthetic before any SQL runs', () => {
    for (const bad of ['K\'; DROP TABLE users; --', 'UPPER.case', '', 'a']) {
      expect(() => closureState(bad), bad).toThrow();
      expect(() => auditCount(bad), bad).toThrow();
    }
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('read the state and time of one User through the schema and the username', () => {
    const stored = { accountState: 'CLOSURE_REQUESTED', closureRequestedAt: '2026-12-16T09:30:00.123456Z' };
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(stored));
    expect(closureState(username)).toEqual(stored);
    const sql = (vi.mocked(execFileSync).mock.calls[0][2] as { input: string }).input;
    expect(sql).toContain(`${schema}.users`);
    expect(sql).toContain(`'${username}'`);
  });

  it('read no row as an error and no audit rows as an empty count', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('');
    expect(() => closureState(username)).toThrow();
    vi.mocked(execFileSync).mockReturnValueOnce('{}');
    expect(auditCount(username)).toEqual({});
    vi.mocked(execFileSync).mockReturnValueOnce('{"CURRENT_PASSWORD_FAILED": 2}');
    expect(auditCount(username)).toEqual({ CURRENT_PASSWORD_FAILED: 2 });
  });
});

describe('request matchers', () => {
  const at = (path: string, origin = apiUrl) => new URL(path, origin);

  it('match the request POST and the read GET on the API origin only, and never each other', () => {
    expect(isClosureRequest(at(closureRoutes.api), 'POST')).toBe(true);
    expect(isClosureRequest(at(closureRoutes.api), 'GET')).toBe(false);
    expect(isClosureRequest(at(closureRoutes.api, 'http://example.test'), 'POST')).toBe(false);
    expect(isClosureRequest(at('/api/user/me/orders'), 'POST')).toBe(false);
    expect(isClosureRead(at(closureRoutes.api), 'GET')).toBe(true);
    expect(isClosureRead(at(closureRoutes.api), 'POST')).toBe(false);
    expect(isClosureRead(at(closureRoutes.api, 'http://example.test'), 'GET')).toBe(false);
  });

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
