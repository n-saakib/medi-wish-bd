import { execFileSync } from 'node:child_process';
import type { APIResponse, Page, Response } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import {
  catalogFingerprint, dispatchedSnapshot, expectOutcomeItem, forbiddenCustomerOutcomeKeys, isDeliveredRequest,
  isFailedRequest, isRetryRequest, isReturnedRequest, isStaffFailedRequest, outcomeApi, outcomeCopy, outcomeKeysIn,
  outcomeKinds, outcomeRoutes, retryResponseWhere, staffFailedResponseWhere, statusNotes, syntheticNote, trackerStates,
  trackerSteps, deliveredResponseWhere, failedResponseWhere, returnedResponseWhere,
} from './browser/deliveryOutcomeSupport';
import { customerOrderStatuses } from './browser/orderHistorySupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 41 browser specs trust these helpers to tell a Delivered or Failed answer from a leak, one outcome command
// from another (the delivery and the staff `failed` routes share a name), the five tracker steps from a wrong state, and
// the status notes and frozen snapshot of one Order from another's: a matcher that took the staff route for the
// assignee's, a tracker table that marked Failed done, or SQL that read the wrong Order would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const idB = '7a1e2f3c-4d5b-4c6a-8e9f-0a1b2c3d4e5f';
const tracking = 'MW-7K3Q-92XD';
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

const item = (overrides: Record<string, unknown> = {}) => ({
  id: idA, trackingNumber: tracking, version: 5, status: 'DELIVERED', pickupAllowed: false,
  recipientName: 'Rahim Uddin', mobile: '01711111111', addressLine: 'House 4', city: 'Dhaka',
  lines: [{ name: 'Napa', saleUnit: 'Strip', quantity: 2 }], cashToCollect: '42.25', previousAttempt: null, cancellationRequested: false, ...overrides,
});

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('contract', () => {
  it('names the five outcome routes by Order id', () => {
    expect(outcomeRoutes.delivered(idA)).toBe(`/api/delivery/orders/${idA}/delivered`);
    expect(outcomeRoutes.failed(idA)).toBe(`/api/delivery/orders/${idA}/failed`);
    expect(outcomeRoutes.retry(idA)).toBe(`/api/staff/orders/${idA}/retry`);
    expect(outcomeRoutes.returned(idA)).toBe(`/api/staff/orders/${idA}/returned`);
    expect(outcomeRoutes.staffFailed(idA)).toBe(`/api/staff/orders/${idA}/failed`);
  });

  it('fills the history and card lines and keeps the plan copy', () => {
    expect(outcomeCopy.deliveredBody(tracking)).toBe(`${tracking} handed to the customer.`);
    expect(outcomeCopy.previousAttempt('24 Sep 2026, 2:15 pm', 'Nobody home')).toBe('Previous attempt 24 Sep 2026, 2:15 pm: “Nobody home”');
    expect(outcomeCopy.lastAttempt('t', 'n')).toBe('Last attempt failed · t · “n”');
    expect(outcomeCopy.deliveredEntry('t', 'aa.dp.1')).toBe('Delivered · t · aa.dp.1');
    expect(outcomeCopy.failedEntry('t', 'aa.dp.1', 'n')).toBe('Delivery failed · t · aa.dp.1 — “n”');
    expect(outcomeCopy.returnedEntry('t', 'admin.a')).toBe('Returned · t · admin.a');
    expect(outcomeCopy.ineligibleOut).toBe('This person can no longer deliver.');
    expect(outcomeCopy.alreadyUpdated).toBe('This order was already updated.');
    expect(outcomeCopy.noteRequired).toBe('Write a short note.');
  });

  it('gives a synthetic note with a random suffix, within the 500-character rule', () => {
    const [a, b] = [syntheticNote(), syntheticNote()];
    expect(a).toMatch(/^Synthetic: nobody home [0-9a-f]{6}$/);
    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(500);
  });

  it('forbids the note, the previous attempt and the assignee in a customer answer', () => {
    for (const key of ['note', 'previousAttempt', 'deliveryPerson', 'assignments', 'actor', 'history']) {
      expect(forbiddenCustomerOutcomeKeys).toContain(key);
    }
    expect(outcomeKeysIn(JSON.stringify({ status: 'DELIVERED', lines: [{ name: 'Napa' }] }))).toEqual([]);
    expect(outcomeKeysIn(JSON.stringify({ lines: [{ note: 'x' }], history: [{ actor: 'a' }] }))).toEqual(['actor', 'history', 'note']);
    expect(outcomeKeysIn('not json')).toEqual([]);
  });
});

describe('tracker states', () => {
  it('has five steps and marks done, current and todo by status', () => {
    expect(trackerSteps).toEqual(['Placed', 'Confirmed', 'Ready', 'On the way', 'Delivered']);
    expect(trackerStates('PLACED')).toEqual(['current', 'todo', 'todo', 'todo', 'todo']);
    expect(trackerStates('CONFIRMED')).toEqual(['done', 'current', 'todo', 'todo', 'todo']);
    expect(trackerStates('READY_FOR_DELIVERY')).toEqual(['done', 'done', 'current', 'todo', 'todo']);
    expect(trackerStates('OUT_FOR_DELIVERY')).toEqual(['done', 'done', 'done', 'current', 'todo']);
    expect(trackerStates('FAILED_DELIVERY')).toEqual(['done', 'done', 'done', 'current', 'todo']);
  });

  it('marks all five done for Delivered with none current, and hides the tracker for Cancelled and Returned', () => {
    expect(trackerStates('DELIVERED')).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(trackerStates('CANCELLED')).toBeNull();
    expect(trackerStates('RETURNED')).toBeNull();
    for (const status of customerOrderStatuses) {
      const states = trackerStates(status);
      if (states !== null) expect(states.filter((state) => state === 'current').length).toBeLessThanOrEqual(1);
    }
  });
});

describe('checks', () => {
  it('expectOutcomeItem accepts a Delivered and a Failed answer and refuses a status, a pickup or a leak out of place', () => {
    expect(expectOutcomeItem(item(), { status: 'DELIVERED', id: idA, version: 5, previousAttempt: null }).status).toBe('DELIVERED');
    const failed = item({ status: 'FAILED_DELIVERY', previousAttempt: { at: '2026-12-10T08:15:00.000001Z', note: 'Nobody home' } });
    expect(expectOutcomeItem(failed, { status: 'FAILED_DELIVERY', previousAttempt: { note: 'Nobody home' } }).status)
      .toBe('FAILED_DELIVERY');
    expect(() => expectOutcomeItem(failed, { status: 'DELIVERED' })).toThrow();
    expect(() => expectOutcomeItem(item(), { status: 'DELIVERED', previousAttempt: { note: 'Nobody home' } })).toThrow();
    expect(() => expectOutcomeItem(item({ status: 'READY_FOR_DELIVERY', pickupAllowed: true }), { status: 'DELIVERED' })).toThrow();
    expect(() => expectOutcomeItem(item({ pickupAllowed: true }), { status: 'DELIVERED' })).toThrow();
    expect(() => expectOutcomeItem(item({ deliveryPerson: 'aa.dp.1' }), { status: 'DELIVERED' })).toThrow();
    expect(() => expectOutcomeItem(item({ previousAttempt: { at: 'yesterday', note: 'x' } }), { status: 'DELIVERED' })).toThrow();
  });
});

describe('API client', () => {
  it('sends delivered and returned as {version}, failed as {version, note} and retry as {version, deliveryPersonId}', async () => {
    const call = vi.fn(async () => ({}) as APIResponse);
    const api = outcomeApi({ call } as unknown as ApiSession);
    await api.delivered(idA, 2);
    await api.failed(idA, 3, 'Nobody home');
    await api.staffFailed(idA, 4, 'Assignee left');
    await api.retry(idA, 5, idB);
    await api.returned(idA, 6);
    await api.raw('POST', outcomeRoutes.delivered(idA), 'version=2', { 'Content-Type': 'text/plain' }, null);
    const json = { 'Content-Type': 'application/json' };
    expect(call.mock.calls).toEqual([
      ['POST', `/api/delivery/orders/${idA}/delivered`, { data: '{"version":2}', headers: json }],
      ['POST', `/api/delivery/orders/${idA}/failed`, { data: '{"version":3,"note":"Nobody home"}', headers: json }],
      ['POST', `/api/staff/orders/${idA}/failed`, { data: '{"version":4,"note":"Assignee left"}', headers: json }],
      ['POST', `/api/staff/orders/${idA}/retry`, { data: `{"version":5,"deliveryPersonId":"${idB}"}`, headers: json }],
      ['POST', `/api/staff/orders/${idA}/returned`, { data: '{"version":6}', headers: json }],
      ['POST', `/api/delivery/orders/${idA}/delivered`, { data: 'version=2', headers: { 'Content-Type': 'text/plain' }, token: null }],
    ]);
  });
});

describe('SQL readers', () => {
  it('reads the status notes of one Order, oldest first', () => {
    const rows = [{ toStatus: 'OUT_FOR_DELIVERY', note: null }, { toStatus: 'FAILED_DELIVERY', note: 'Nobody home' }];
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify(rows));
    expect(statusNotes(tracking)).toEqual(rows);
    expect(sqlOf()).toContain(`${schema}.order_status_changes c`);
    expect(sqlOf()).toContain('ORDER BY c.occurred_at, c.order_version');
    expect(sqlOf()).toContain(`tracking_number = '${tracking}'`);
  });

  it('reads the dispatched snapshot: revision, first pickup time, lines and totals', () => {
    const snapshot = {
      revision: 1, dispatchedAt: '2026-12-10T06:00:00+00:00', lines: [{ name: 'Napa', saleUnit: 'Strip', quantity: 2 }],
      itemsTotal: '38.00', savingTotal: '0.00', deliveryFee: '17.25', originalTotal: '55.25',
    };
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify(snapshot));
    expect(dispatchedSnapshot(tracking)).toEqual(snapshot);
    expect(sqlOf()).toContain('dispatched_contents_revision');
    expect(sqlOf()).toContain('dispatched_at');
    expect(sqlOf()).toContain(`${schema}.order_lines l WHERE l.order_id = o.id`);
    vi.mocked(execFileSync).mockReturnValue('');
    expect(() => dispatchedSnapshot(tracking)).toThrow('found no Order');
  });

  it('reads the catalog fingerprint: the Order\'s Product rows and the stock-like table counts', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('').mockReturnValueOnce('[{"id":"p1","version":3}]');
    expect(catalogFingerprint(tracking)).toEqual({ products: [{ id: 'p1', version: 3 }], stockTables: {} });
    expect(sqlOf(0)).toContain('(stock|inventory|reservation)');
    expect(sqlOf(1)).toContain(`${schema}.products p`);
    expect(sqlOf(1)).toContain(`${schema}.order_lines l`);
    vi.mocked(execFileSync).mockReset();
    vi.mocked(execFileSync).mockReturnValueOnce('stock_levels\nstock_moves').mockReturnValueOnce('{"stock_levels":2,"stock_moves":0}')
      .mockReturnValueOnce('[]');
    expect(catalogFingerprint(tracking).stockTables).toEqual({ stock_levels: 2, stock_moves: 0 });
    expect(sqlOf(1)).toContain(`SELECT 'stock_levels' AS t, (SELECT count(*) FROM ${schema}.stock_levels)`);
  });

  it('refuses a table name that is not a plain identifier', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('stock; DROP TABLE x');
    expect(() => catalogFingerprint(tracking)).toThrow('Unexpected table name');
  });

  it('checks the Tracking Number and the schema before building SQL', () => {
    expect(() => statusNotes("MW-7K3Q-92XD'; DROP TABLE orders; --")).toThrow();
    expect(() => dispatchedSnapshot('mw-7k3q-92xd')).toThrow();
    expect(() => catalogFingerprint('')).toThrow();
    vi.stubEnv(testSchemaVariable, 'public');
    expect(() => statusNotes(tracking)).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

describe('request matchers and waiters', () => {
  const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

  it('tells the five outcome commands apart, and the delivery failed route from the staff one', () => {
    expect(isDeliveredRequest(at(`/api/delivery/orders/${idA}/delivered`), 'POST')).toBe(true);
    expect(isDeliveredRequest(at(`/api/delivery/orders/${idA}/delivered`), 'GET')).toBe(false);
    expect(isDeliveredRequest(at(`/api/delivery/orders/${idA}/pickup`), 'POST')).toBe(false);
    expect(isDeliveredRequest(at(`/api/delivery/orders/${idA}/delivered`, 'http://example.test'), 'POST')).toBe(false);
    expect(isFailedRequest(at(`/api/delivery/orders/${idA}/failed`), 'POST')).toBe(true);
    expect(isFailedRequest(at(`/api/staff/orders/${idA}/failed`), 'POST')).toBe(false);
    expect(isStaffFailedRequest(at(`/api/staff/orders/${idA}/failed`), 'POST')).toBe(true);
    expect(isStaffFailedRequest(at(`/api/delivery/orders/${idA}/failed`), 'POST')).toBe(false);
    expect(isRetryRequest(at(`/api/staff/orders/${idA}/retry`), 'POST')).toBe(true);
    expect(isRetryRequest(at(`/api/staff/orders/${idA}/returned`), 'POST')).toBe(false);
    expect(isReturnedRequest(at(`/api/staff/orders/${idA}/returned`), 'POST')).toBe(true);
    expect(isReturnedRequest(at(`/api/staff/orders/${idA}/retry`), 'POST')).toBe(false);
    expect(outcomeKinds.map(([kind]) => kind)).toEqual(['delivered', 'failed', 'retry', 'returned', 'staffFailed']);
  });

  it('waits for the next answered outcome response, skipping a 401', () => {
    const predicates: ((response: Response) => boolean)[] = [];
    const fakePage = {
      waitForResponse: (predicate: (response: Response) => boolean) => { predicates.push(predicate); return Promise.resolve(); },
    } as unknown as Page;
    for (const waiter of [deliveredResponseWhere, failedResponseWhere, retryResponseWhere, returnedResponseWhere,
      staffFailedResponseWhere]) void waiter(fakePage);
    const answer = (status: number, requestPath: string) => ({
      status: () => status, url: () => `${apiUrl}${requestPath}`, request: () => ({ method: () => 'POST' }),
    }) as unknown as Response;
    const [delivered, failed, retry, returned, staffFailed] = predicates;
    expect(delivered(answer(409, `/api/delivery/orders/${idA}/delivered`))).toBe(true);
    expect(delivered(answer(401, `/api/delivery/orders/${idA}/delivered`))).toBe(false);
    expect(failed(answer(200, `/api/staff/orders/${idA}/failed`))).toBe(false);
    expect(staffFailed(answer(200, `/api/staff/orders/${idA}/failed`))).toBe(true);
    expect(retry(answer(200, `/api/staff/orders/${idA}/retry`))).toBe(true);
    expect(returned(answer(200, `/api/staff/orders/${idA}/retry`))).toBe(false);
  });
});
