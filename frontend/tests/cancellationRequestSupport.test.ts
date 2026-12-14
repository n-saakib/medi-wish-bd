import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  byLine, cancelRequestRows, cancellationFixture, cancellationRequestCopyKeys, cancellationRequestRoutes,
  forbiddenRequestKeys, isCancelRequestRequest, isCoordinationNoteRequest, missingCopyKeys, noteBody, requestBody,
  requestKeysIn, requestNoteMaxLength, shapeDifferences, syntheticCoordinationNote, syntheticRequestNote, countNoteCalls,
  countRequestCalls,
} from './browser/cancellationRequestSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// U-T1 (Ticket 43 e2e plan section 5): the Ticket 43 specs trust these helpers to read the right copy, to send the exact
// bodies, to refuse an unsafe Tracking Number before it reaches SQL, to match only the two new commands and to tell the
// C1 shapes from a drift. A loose matcher or a shape check that ignored key order would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const tracking = 'MW-7K3Q-92XD';
const id = '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('copy', () => {
  it('lists every namespace the helpers read', () => {
    expect(Object.keys(cancellationRequestCopyKeys)).toEqual(['staffOrders', 'delivery', 'orders']);
  });

  it('finds every messages/en.json key (red until the Ticket 43 copy exists)', () => {
    expect(missingCopyKeys()).toEqual([]);
  });
});

describe('contract', () => {
  it('names the two routes under the Order and sends exactly the plan bodies', () => {
    expect(cancellationRequestRoutes.request(id)).toBe(`/api/staff/orders/${id}/cancellation-request`);
    expect(cancellationRequestRoutes.note(id)).toBe(`/api/staff/orders/${id}/cancellation-request/notes`);
    expect(Object.keys(requestBody(3, 'STORE_CAUSED', 'x'))).toEqual(['version', 'reason', 'note']);
    expect(Object.keys(noteBody(3, 'x'))).toEqual(['version', 'note']);
    expect(requestBody(3, 'CUSTOMER_REQUEST', 'x')).toEqual({ version: 3, reason: 'CUSTOMER_REQUEST', note: 'x' });
  });

  it('writes distinct synthetic notes inside the 500-unit bound', () => {
    const [a, b] = [syntheticRequestNote(), syntheticRequestNote()];
    expect(a).not.toBe(b);
    expect(syntheticCoordinationNote()).not.toBe(syntheticRequestNote());
    for (const note of [a, b, syntheticCoordinationNote()]) {
      expect(note.length > 0 && note.length <= requestNoteMaxLength && note === note.trim()).toBe(true);
      expect(note).not.toMatch(/[\u0000-\u0009\u000B-\u001F]/);
    }
  });

  it('prints the card line as the formatted time, a middle dot and the actor', () => {
    expect(byLine('2026-12-10T09:30:00.000001Z', 'moderator.m')).toMatch(/ · moderator\.m$/);
  });
});

describe('C1 fixture and shape check', () => {
  const fixture = cancellationFixture();

  it('holds the staff detail with the request between assignments and guestAccess, open then closed', () => {
    for (const detail of [fixture.staffDetailOpen, fixture.staffDetailDelivered, fixture.staffDetailReturned]) {
      const keys = Object.keys(detail);
      expect(keys.indexOf('cancellationRequest')).toBe(keys.indexOf('assignments') + 1);
      expect(keys.indexOf('guestAccess')).toBe(keys.indexOf('cancellationRequest') + 1);
      expect(Object.keys(detail.cancellationRequest!)).toEqual(['reason', 'note', 'at', 'actor', 'outcome', 'notes']);
    }
    expect(fixture.staffDetailOpen.cancellationRequest?.outcome).toBeNull();
    expect(fixture.staffDetailDelivered.cancellationRequest?.outcome).toBe('DELIVERED');
    expect(fixture.staffDetailReturned.cancellationRequest?.outcome).toBe('RETURNED');
    expect(fixture.staffDetailReturned.history.at(-1)?.status).toBe('RETURNED');
  });

  it('puts the flags where the plan says and shows the customer REQUESTED with no new key', () => {
    expect(Object.keys(fixture.queueItemOpen).indexOf('cancellationRequested')).toBe(Object.keys(fixture.queueItemOpen).indexOf('status') + 1);
    expect(Object.keys(fixture.deliveryItemRequested).at(-1)).toBe('cancellationRequested');
    expect(fixture.deliveryItemRequested.cancellationRequested).toBe(true);
    expect(fixture.deliveryItemPlain.cancellationRequested).toBe(false);
    expect(fixture.deliveredAnswer.cancellationRequested).toBe(false);
    expect(fixture.failedAnswer.cancellationRequested).toBe(false);
    expect(fixture.customerDetailRequested.cancellation).toBe('REQUESTED');
    expect(Object.keys(fixture.customerDetailRequested)).toEqual(['id', 'trackingNumber', 'status', 'cancellation',
      'paymentMethod', 'placedAt', 'lines', 'summary', 'delivery', 'payment']);
    expect(requestKeysIn(JSON.stringify(fixture.customerDetailRequested))).toEqual([]);
    expect(requestKeysIn(JSON.stringify(fixture.deliveryItemRequested))).toEqual([]);
  });

  it('holds the command bodies of plan 4.1', () => {
    expect(Object.keys(fixture.commandBodies.request)).toEqual(['version', 'reason', 'note']);
    expect(Object.keys(fixture.commandBodies.note)).toEqual(['version', 'note']);
    expect(fixture.commandBodies.returned).toEqual({ version: 11 });
  });

  it('accepts the same shape and refuses a missing, extra, reordered or retyped key', () => {
    const example = { a: 1, b: { c: 'x', d: [{ e: true }] }, f: null };
    expect(shapeDifferences({ a: 2, b: { c: 'y', d: [{ e: false }, { e: true }] }, f: 'text' }, example)).toEqual([]);
    expect(shapeDifferences({ a: 2, b: { c: 'y', d: [] }, f: null }, example), 'an empty list').toEqual([]);
    expect(shapeDifferences({ a: 1, b: { c: 'x', d: [] } }, example), 'a missing key').not.toEqual([]);
    expect(shapeDifferences({ a: 1, b: { c: 'x', d: [] }, f: null, g: 1 }, example), 'an extra key').not.toEqual([]);
    expect(shapeDifferences({ b: { c: 'x', d: [] }, a: 1, f: null }, example), 'a reordered key').not.toEqual([]);
    expect(shapeDifferences({ a: '1', b: { c: 'x', d: [] }, f: null }, example), 'a retyped leaf').not.toEqual([]);
    expect(shapeDifferences({ a: 1, b: { c: 'x', d: [{ e: 1 }] }, f: null }, example), 'a retyped list item').not.toEqual([]);
    expect(shapeDifferences(fixture.staffDetailOpen, fixture.staffDetailOpen)).toEqual([]);
    expect(shapeDifferences({ ...fixture.deliveredAnswer, extra: 1 }, fixture.deliveredAnswer)).not.toEqual([]);
  });

  it('finds the forbidden request keys at any depth and nothing in plain text', () => {
    expect(forbiddenRequestKeys).toContain('cancellationRequest');
    expect(requestKeysIn(JSON.stringify({ a: [{ notes: [] }], b: { reason: 'x' } }))).toEqual(['notes', 'reason']);
    expect(requestKeysIn('not json')).toEqual([]);
  });
});

describe('SQL reader', () => {
  it('refuses a Tracking Number that is not one before any SQL runs', () => {
    for (const bad of ['MW-7K3Q-92XD\'; --', 'mw-7k3q-92xd', '', 'MW-7K3Q']) {
      expect(() => cancelRequestRows(bad), bad).toThrow();
    }
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('reads the request and the notes of one Order through the schema and the Tracking Number', () => {
    const request = { reason: 'CUSTOMER_REQUEST', note: 'n', orderVersion: 6, actor: 'moderator.m',
      requestedAt: '2026-12-14T09:00:00.000001Z', hasRequestId: true };
    const notes = [{ note: 'm', orderVersion: 7, actor: 'moderator.m', notedAt: '2026-12-14T09:10:00.000001Z', hasRequestId: true }];
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(request)).mockReturnValueOnce(JSON.stringify(notes));
    expect(cancelRequestRows(tracking)).toEqual({ request, notes });
    const sqls = vi.mocked(execFileSync).mock.calls.map((call) => (call[2] as { input: string }).input);
    expect(sqls[0]).toContain(`${schema}.cancellation_requests`);
    expect(sqls[1]).toContain(`${schema}.cancellation_request_notes`);
    for (const sql of sqls) expect(sql).toContain(`'${tracking}'`);
    expect(sqls[1], 'notes come oldest first').toContain('ORDER BY n.order_version');
  });

  it('reads no request and no notes as null and an empty list', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('null').mockReturnValueOnce('[]');
    expect(cancelRequestRows(tracking)).toEqual({ request: null, notes: [] });
    vi.mocked(execFileSync).mockReturnValueOnce('').mockReturnValueOnce('');
    expect(cancelRequestRows(tracking), 'empty output').toEqual({ request: null, notes: [] });
  });
});

describe('request matchers', () => {
  const at = (path: string, origin = apiUrl) => new URL(path, origin);

  it('match the request POST and the note POST on the API origin only, and never each other', () => {
    const request = `/api/staff/orders/${id}/cancellation-request`;
    expect(isCancelRequestRequest(at(request), 'POST')).toBe(true);
    expect(isCancelRequestRequest(at(request), 'GET')).toBe(false);
    expect(isCancelRequestRequest(at(`${request}/notes`), 'POST')).toBe(false);
    expect(isCancelRequestRequest(at(`/api/staff/orders/${id}/returned`), 'POST')).toBe(false);
    expect(isCancelRequestRequest(at(request, 'http://example.test'), 'POST')).toBe(false);
    expect(isCoordinationNoteRequest(at(`${request}/notes`), 'POST')).toBe(true);
    expect(isCoordinationNoteRequest(at(request), 'POST')).toBe(false);
    expect(isCoordinationNoteRequest(at(`${request}/notes`), 'PUT')).toBe(false);
    expect(isCoordinationNoteRequest(at(`${request}/notes`, 'http://example.test'), 'POST')).toBe(false);
  });

  it('count the calls of a page record by rebuilding each on the API origin', () => {
    const recorded = { calls: [
      { method: 'POST', path: `/api/staff/orders/${id}/cancellation-request`, query: '' },
      { method: 'POST', path: `/api/staff/orders/${id}/cancellation-request/notes`, query: '' },
      { method: 'POST', path: `/api/staff/orders/${id}/cancellation-request/notes`, query: '' },
      { method: 'GET', path: `/api/staff/orders/${id}`, query: '' },
    ] };
    expect(countRequestCalls(recorded)).toBe(1);
    expect(countNoteCalls(recorded)).toBe(2);
  });
});
