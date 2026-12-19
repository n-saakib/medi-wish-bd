import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeSessionCountById, auditCount, auditCountById, closureBody, closureBodyLimit, closureCopy, closureCopyKeys,
  closureErrorKeys, closureRoutes, closureState, closureStateById, closureStates, closureViewKeys, completionAudits,
  countClosureCalls, currentPasswordMaxLength, isClosureRead, isClosureRequest, microInstant, missingCopyKeys,
  outboxRowCount, removedAfterCompletion, removedData, removedDataSql, retainedEvidence, retainedEvidenceSql,
  sessionStatesById, userIdOf,
} from './browser/accountClosureSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// U-T1 (Ticket 46 e2e plan section 5): the Ticket 46 specs trust these helpers to read the right copy, to send the exact
// body, to compare request times at microsecond precision, to refuse an unsafe username before it reaches SQL and to match
// only the two closure requests. A loose matcher or a timestamp comparison that ignored the fraction would let a defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const username = 'closure.k1a2b3c4';
const userId = '0b8f3c52-5d1e-4c43-9a57-0e8d3a1b6c77';
const trackingNumber = 'MW-ABCD-2345';
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('copy', () => {
  it('lists every namespace the helpers read', () => {
    expect(Object.keys(closureCopyKeys)).toEqual(['account', 'closure', 'errors', 'home', 'signIn', 'cart', 'checkout',
      'profile', 'addresses', 'adminProfiles']);
  });

  it('reads the deletion bullet (not the removed read-only one) and the Ticket 47 notices', () => {
    expect(closureCopyKeys.closure).toContain('deletion');
    expect(closureCopyKeys.closure).not.toContain('readOnly');
    expect(closureCopyKeys.home).toEqual(['accountClosed']);
    expect(closureCopyKeys.signIn).toEqual(['sessionExpired']);
    expect(closureCopyKeys.errors).toContain('authenticationFailed');
  });

  it('formats the deletion bullet by count: "straight away" for none, "when they finish" for any other', () => {
    expect(closureCopy.deletion(0)).toMatch(/straight away/);
    expect(closureCopy.deletion(0)).not.toMatch(/When they finish/);
    expect(closureCopy.deletion(1)).toMatch(/When they finish/);
    expect(closureCopy.deletion(2)).toBe(closureCopy.deletion(1));
    expect(closureCopy.accountClosed).toMatch(/closed/i);
  });

  it('finds every messages/en.json key (red until `closure.deletion` and `home.accountClosed` exist, Ticket 47)', () => {
    expect(missingCopyKeys()).toEqual([]);
  });
});

describe('contract', () => {
  it('admits the terminal CLOSED state beside the two Ticket 46 states', () => {
    expect([...closureStates]).toEqual(['ACTIVE', 'CLOSURE_REQUESTED', 'CLOSED']);
  });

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

describe('id-keyed readers (Ticket 47: a completed account has no registered username)', () => {
  const readers: [string, (id: string) => unknown][] = [
    ['closureStateById', closureStateById], ['auditCountById', auditCountById],
    ['activeSessionCountById', activeSessionCountById], ['sessionStatesById', sessionStatesById],
    ['removedData', removedData], ['completionAudits', completionAudits], ['retainedEvidence', (id) => retainedEvidence(id)],
  ];

  it.each(readers)('%s refuses an id that is not a UUID before any SQL runs', (_name, read) => {
    for (const bad of ['', 'closed:0b8f3c525d1e4c439a570e8d3a1b6c77', `${userId}'; DROP TABLE users; --`, 'closure.k1a2b3c4',
      userId.slice(1), `${userId}0`]) {
      expect(() => read(bad), bad).toThrow(/UUID/);
    }
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it.each(readers)('%s needs the schema of the test API setup even for a UUID', (_name, read) => {
    vi.stubEnv(testSchemaVariable, '');
    expect(() => read(userId)).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('read by the id column, never by username', () => {
    vi.mocked(execFileSync).mockReturnValue('{}');
    for (const read of [closureStateById, auditCountById, removedData]) read(userId);
    vi.mocked(execFileSync).mockReturnValueOnce('0');
    activeSessionCountById(userId);
    for (let call = 0; call < vi.mocked(execFileSync).mock.calls.length; call += 1) {
      expect(sqlOf(call), `call ${call}`).toContain(`'${userId}'::uuid`);
      expect(sqlOf(call), `call ${call}`).toContain(`${schema}.`);
      expect(sqlOf(call), `call ${call}`).not.toMatch(/WHERE\s+u\.username\s*=/);
    }
  });

  it('closureStateById adds closed_at and parses the row; no row is an error', () => {
    const stored = { accountState: 'CLOSED', closureRequestedAt: '2026-12-20T08:10:02.123456Z', closedAt: '2026-12-20T08:10:02.123456Z' };
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(stored));
    expect(closureStateById(userId)).toEqual(stored);
    expect(sqlOf()).toContain('closed_at');
    vi.mocked(execFileSync).mockReturnValueOnce('');
    expect(() => closureStateById(userId)).toThrow();
  });

  it('count sessions and outbox rows, and refuse a non-numeric answer', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('3');
    expect(activeSessionCountById(userId)).toBe(3);
    vi.mocked(execFileSync).mockReturnValueOnce('oops');
    expect(() => activeSessionCountById(userId)).toThrow();
    vi.mocked(execFileSync).mockReturnValueOnce('7');
    expect(outboxRowCount()).toBe(7);
    vi.mocked(execFileSync).mockReturnValueOnce('');
    expect(() => outboxRowCount()).toThrow();
  });

  it('list the revoked reasons of the sessions, or none', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('account-closed\nactive');
    expect(sessionStatesById(userId)).toEqual(['account-closed', 'active']);
    vi.mocked(execFileSync).mockReturnValueOnce('');
    expect(sessionStatesById(userId)).toEqual([]);
  });

  it('userIdOf reads the stored id of a registered username and refuses a non-UUID answer', () => {
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify({ id: userId, username, accountState: 'ACTIVE' }));
    expect(userIdOf(username)).toBe(userId);
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify({ id: 'x', username, accountState: 'ACTIVE' }));
    expect(() => userIdOf(username)).toThrow();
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

  it('reports presence and counts only, and the empty state is all false and zero', () => {
    expect(Object.values(removedAfterCompletion).filter((value) => typeof value === 'string')).toEqual(['pseudonym']);
    const counts = Object.entries(removedAfterCompletion).filter(([, value]) => typeof value === 'number');
    expect(counts.length).toBe(7);
    expect(counts.every(([, value]) => value === 0)).toBe(true);
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(removedAfterCompletion));
    expect(removedData(userId)).toEqual(removedAfterCompletion);
  });

  it('completionAudits parses the rows, or none', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('[{"occurredAt":"2026-12-20T08:10:02.000001Z","hasSession":false}]');
    expect(completionAudits(userId)).toEqual([{ occurredAt: '2026-12-20T08:10:02.000001Z', hasSession: false }]);
    expect(sqlOf()).toContain("'ACCOUNT_CLOSED'");
    vi.mocked(execFileSync).mockReturnValueOnce('');
    expect(completionAudits(userId)).toEqual([]);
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

  it('returns the non-empty evidence keyed by Tracking Number', () => {
    const evidence = { [trackingNumber]: { order: { status: 'DELIVERED' }, lines: [] } };
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(evidence));
    expect(retainedEvidence(userId, { skip: ['MW-WXYZ-2345'] })).toEqual(evidence);
  });

  it('refuses a skipped value that is not a Tracking Number before any SQL runs', () => {
    for (const bad of ["MW-ABCD-2345'; DROP TABLE orders; --", 'mw-abcd-2345', 'MW-ABCD-234I', '']) {
      expect(() => retainedEvidence(userId, { skip: [bad] }), bad).toThrow(/Tracking Number/);
    }
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('reads the Orders of the user id with every evidence table and leaves skipped Orders out', () => {
    const sql = retainedEvidenceSql(schema, userId, { skip: [trackingNumber, 'MW-WXYZ-2345'] });
    expect(sql).toContain(`o.customer_user_id = '${userId}'::uuid`);
    for (const table of ['order_lines', 'order_revisions', 'order_revision_lines', 'order_status_changes', 'order_reviews',
      'order_assignments', 'cod_collections', 'refund_requests', 'refunds', 'cancellation_requests', 'outbox_events']) {
      expect(sql, table).toContain(`${schema}.${table} x`);
    }
    expect(sql).toContain(`NOT IN ('${trackingNumber}', 'MW-WXYZ-2345')`);
    expect(retainedEvidenceSql(schema, userId)).not.toContain('NOT IN');
  });

  it('adds delivery rows only when asked (the jar worker writes them every 0.5 s)', () => {
    expect(retainedEvidenceSql(schema, userId)).not.toContain('notification_deliveries');
    expect(retainedEvidenceSql(schema, userId, { deliveries: false })).not.toContain('notification_deliveries');
    expect(retainedEvidenceSql(schema, userId, { deliveries: true })).toContain(`${schema}.notification_deliveries d`);
  });
});
