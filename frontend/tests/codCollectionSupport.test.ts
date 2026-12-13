import { execFileSync } from 'node:child_process';
import type { APIResponse } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import {
  collectedAtOf, collectedExpectation, collectionApi, collectionCopy, collectionRoutes, collectionRows, collectionTotal,
  deliveredAt, dhakaInput, dispatchedAt, expectPayment, expectRecordRequestBody, expectVoidRequestBody,
  isCollectionCommand, isCollectionRequest, isVoidRequest, minuteFloor, moneyDifference, moneyOf, moneySum, moneyTimes,
  queueTabOrder, recordBody, shiftMinutes, syntheticCollectionNote, syntheticVoidReason, voidBody,
} from './browser/codCollectionSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 42 browser specs trust these helpers to tell a record from a void (the two paths share a prefix), a body
// with four keys from one with three, a Dhaka wall-clock value from a UTC one, and one Order's collection rows from
// another's: a matcher that took the void route for the record route, a clock helper off by the +06:00 offset, or SQL
// that read the wrong Order would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const tracking = 'MW-7K3Q-92XD';
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('contract', () => {
  it('names the two routes by Order id', () => {
    expect(collectionRoutes.record(idA)).toBe(`/api/staff/orders/${idA}/collection`);
    expect(collectionRoutes.void(idA)).toBe(`/api/staff/orders/${idA}/collection/void`);
  });

  it('keeps the plan copy and fills its templates', () => {
    expect(collectionCopy.record).toBe('Record cash collected');
    expect(collectionCopy.recordBody(tracking))
      .toBe(`Enter the cash the store actually received for ${tracking}. This does not change the delivery status.`);
    expect(collectionCopy.hint('16.00', 'less')).toBe('This is ৳16.00 less than the order total. Explain the difference in the note.');
    expect(collectionCopy.hint('1,234.00'.replace(',', ''), 'more'))
      .toBe('This is ৳1,234.00 more than the order total. Explain the difference in the note.');
    expect(collectionCopy.entry('316.00', '10 Dec 2026, 4:05 pm', 'moderator.m', '10 Dec 2026, 4:10 pm'))
      .toBe('৳316.00 received 10 Dec 2026, 4:05 pm · recorded by moderator.m on 10 Dec 2026, 4:10 pm');
    expect(collectionCopy.voidedEntry('10 Dec 2026, 5:00 pm', 'admin.a', 'Mistake')).toBe('Voided 10 Dec 2026, 5:00 pm by admin.a: “Mistake”');
    expect(collectionCopy.chipNotCollected).toBe('COD · not collected');
    expect(collectionCopy.chipCollected).toBe('COD · collected');
    expect(collectionCopy.noteOptional).toBe('Note (optional)');
    expect(collectionCopy.noteRequired).toBe('Note (required)');
    expect(collectionCopy.amountError).toBe('Enter an amount such as 316 or 316.50.');
    expect(collectionCopy.voidTitle).toBe('Void this collection?');
    expect(collectionCopy.tab).toBe('Cash to record');
    expect(collectionCopy.empty).toBe('No delivered orders are waiting for a cash record.');
  });

  it('lists the queue tabs in the order of the plan, Cash to record before All', () => {
    expect(queueTabOrder).toEqual(['Placed', 'Review', 'Confirmed', 'Ready', 'Failed delivery', 'Cash to record', 'All']);
  });

  it('gives synthetic notes and reasons with a random suffix, within the 500-character rule', () => {
    const [note, reason] = [syntheticCollectionNote(), syntheticVoidReason()];
    expect(note).toMatch(/^Synthetic: customer gave a different amount [0-9a-f]{6}$/);
    expect(reason).toMatch(/^Synthetic: entered by mistake [0-9a-f]{6}$/);
    expect(syntheticCollectionNote()).not.toBe(note);
    expect(note.length).toBeLessThanOrEqual(500);
  });
});

describe('request bodies', () => {
  it('builds the record body with all four keys, the note null unless given', () => {
    expect(JSON.stringify(recordBody({ version: 5, amount: '316.00', collectedAt: '2026-12-10T10:05:00Z' })))
      .toBe('{"version":5,"amount":"316.00","collectedAt":"2026-12-10T10:05:00Z","note":null}');
    expect(recordBody({ version: 5, amount: '1', collectedAt: 'x', note: 'n' }).note).toBe('n');
    expect(JSON.stringify(voidBody({ version: 6, reason: 'Mistake' }))).toBe('{"version":6,"reason":"Mistake"}');
  });

  it('accepts a browser record body of exactly four keys and refuses any other shape', () => {
    const good = { version: 5, amount: '316.50', collectedAt: '2026-12-10T10:05:00Z', note: null };
    expect(expectRecordRequestBody(JSON.stringify(good)).amount).toBe('316.50');
    expect(expectRecordRequestBody(JSON.stringify({ ...good, amount: '316', note: 'n' })).note).toBe('n');
    for (const [what, body] of [
      ['a missing note key', { version: 5, amount: '316', collectedAt: good.collectedAt }],
      ['an extra key', { ...good, actor: 'x' }],
      ['a numeric amount', { ...good, amount: 316 }],
      ['a zero amount', { ...good, amount: '0.00' }],
      ['three decimals', { ...good, amount: '1.234' }],
      ['a leading zero', { ...good, amount: '0316' }],
      ['an offset time', { ...good, collectedAt: '2026-12-10T16:05:00+06:00' }],
      ['a time with seconds', { ...good, collectedAt: '2026-12-10T10:05:30Z' }],
      ['a fractional time', { ...good, collectedAt: '2026-12-10T10:05:00.000Z' }],
      ['a numeric note', { ...good, note: 5 }],
      ['a fractional version', { ...good, version: 1.5 }],
    ] as [string, unknown][]) {
      expect(() => expectRecordRequestBody(JSON.stringify(body)), what).toThrow();
    }
    expect(() => expectRecordRequestBody(null)).toThrow();
  });

  it('accepts a browser void body of exactly version and reason', () => {
    expect(expectVoidRequestBody('{"version":6,"reason":"Mistake"}').reason).toBe('Mistake');
    for (const bad of ['{"version":6}', '{"version":6,"reason":" "}', '{"version":6,"reason":"x","note":null}', '{"version":"6","reason":"x"}']) {
      expect(() => expectVoidRequestBody(bad), bad).toThrow();
    }
    expect(() => expectVoidRequestBody(null)).toThrow();
  });
});

describe('money and the Dhaka clock', () => {
  it('does money arithmetic in whole minor units', () => {
    expect(moneyOf(31650n)).toBe('316.50');
    expect(moneyOf(5n)).toBe('0.05');
    expect(moneySum('316.00', '4.00')).toBe('320.00');
    expect(moneyDifference('316.00', '16.00')).toBe('300.00');
    expect(moneyTimes('316.00', 10)).toBe('3160.00');
    expect(moneySum('0.10', '0.20')).toBe('0.30');
    expect(() => moneyDifference('1.00', '2.00')).toThrow();
  });

  it('formats a datetime-local value in Asia/Dhaka, +06:00, whatever the machine zone', () => {
    expect(dhakaInput('2026-12-10T10:05:30.123456Z')).toBe('2026-12-10T16:05');
    expect(dhakaInput('2026-12-10T18:30:00Z')).toBe('2026-12-11T00:30');
    expect(dhakaInput(new Date('2026-12-10T00:00:00Z'))).toBe('2026-12-10T06:00');
    expect(() => dhakaInput('not a time')).toThrow();
  });

  it('turns a Dhaka datetime-local value into the UTC minute the client sends, and back', () => {
    expect(collectedAtOf('2026-12-10T16:05')).toBe('2026-12-10T10:05:00Z');
    expect(collectedAtOf('2026-12-11T00:30')).toBe('2026-12-10T18:30:00Z');
    expect(collectedAtOf(dhakaInput('2026-12-10T10:05:00Z'))).toBe('2026-12-10T10:05:00Z');
    expect(() => collectedAtOf('2026-12-10 16:05')).toThrow();
  });

  it('floors an instant to its minute and shifts it by whole minutes', () => {
    expect(minuteFloor('2026-12-10T10:05:59.999999Z')).toBe('2026-12-10T10:05:00Z');
    expect(minuteFloor('2026-12-10T10:05:00Z')).toBe('2026-12-10T10:05:00Z');
    expect(shiftMinutes('2026-12-10T10:05:00Z', -2)).toBe('2026-12-10T10:03:00Z');
    expect(shiftMinutes('2026-12-10T23:59:00Z', 10)).toBe('2026-12-11T00:09:00Z');
  });
});

describe('payment expectations', () => {
  it('derives the excess from the amount and the total', () => {
    expect(collectedExpectation('316.00', '316.00')).toMatchObject({ state: 'COLLECTED', collected: '316.00', excess: '0.00', entries: 1, voided: 0 });
    expect(collectedExpectation('316.00', '320.00')).toMatchObject({ collected: '320.00', excess: '4.00' });
    expect(collectedExpectation('316.00', '300.00')).toMatchObject({ collected: '300.00', excess: '0.00' });
    expect(collectedExpectation('316.00', '316.00', { entries: 2, voided: 1, actor: 'admin.a' }))
      .toMatchObject({ entries: 2, voided: 1, active: { actor: 'admin.a' } });
  });

  it('is accepted by expectPayment for a matching detail payment', () => {
    const payment = {
      method: 'COD', state: 'COLLECTED', payable: '316.00', collected: '320.00', excess: '4.00',
      collections: [{
        amount: '320.00', collectedAt: '2026-12-10T10:00:00Z', recordedAt: '2026-12-10T10:05:00Z', actor: 'moderator.m',
        note: 'Rounded up', voidedAt: null, voidedBy: null, voidReason: null,
      }],
      refunded: '0.00', openRefund: '4.00', refundable: '316.00', minApproval: '0.01', ownOrder: false,
      refunds: [{
        id: '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10', source: 'COLLECTION_EXCESS', state: 'PENDING_REVIEW', requestedAmount: '4.00',
        customerReason: null, requestedAt: '2026-12-10T10:05:00Z', approvedAmount: null, decisionReason: null, decidedBy: null,
        decidedAt: null,
      }],
    };
    expect(() => expectPayment(payment, '316.00', collectedExpectation('316.00', '320.00', { actor: 'moderator.m', note: 'Rounded up' }))).not.toThrow();
    expect(() => expectPayment(payment, '316.00', collectedExpectation('316.00', '320.00', { actor: 'admin.a' }))).toThrow();
  });
});

describe('API client', () => {
  it('sends the body as given as JSON, and the due read for the Cash to record tab', async () => {
    const call = vi.fn(async () => ({}) as APIResponse);
    const api = collectionApi({ call } as unknown as ApiSession);
    await api.record(idA, recordBody({ version: 2, amount: '316.00', collectedAt: '2026-12-10T10:05:00Z' }));
    await api.record(idA, { version: 2, amount: '316.00', collectedAt: '2026-12-10T10:05:00Z' });
    await api.void(idA, voidBody({ version: 3, reason: 'Mistake' }));
    await api.raw('POST', collectionRoutes.record(idA), 'amount=1', { 'Content-Type': 'text/plain' }, null);
    await api.due();
    await api.due(2);
    const json = { 'Content-Type': 'application/json' };
    expect(call.mock.calls).toEqual([
      ['POST', `/api/staff/orders/${idA}/collection`, { data: '{"version":2,"amount":"316.00","collectedAt":"2026-12-10T10:05:00Z","note":null}', headers: json }],
      ['POST', `/api/staff/orders/${idA}/collection`, { data: '{"version":2,"amount":"316.00","collectedAt":"2026-12-10T10:05:00Z"}', headers: json }],
      ['POST', `/api/staff/orders/${idA}/collection/void`, { data: '{"version":3,"reason":"Mistake"}', headers: json }],
      ['POST', `/api/staff/orders/${idA}/collection`, { data: 'amount=1', headers: { 'Content-Type': 'text/plain' }, token: null }],
      ['GET', '/api/staff/orders?collection=DUE&page=0'],
      ['GET', '/api/staff/orders?collection=DUE&page=2'],
    ]);
  });
});

describe('SQL readers', () => {
  it('reads the collection rows of one Order, oldest first, without note or reason text', () => {
    const rows = [{
      amount: '316.00', collectedAt: '2026-12-10T10:00:00.000000Z', recordedAt: '2026-12-10T10:05:00.000001Z', actor: 'moderator.m',
      hasRequestId: true, orderVersion: 5, hasNote: false, voided: false, voidedBy: null, hasVoidReason: false, voidOrderVersion: null,
    }];
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(rows));
    expect(collectionRows(tracking)).toEqual(rows);
    const sql = sqlOf();
    expect(sql).toContain(`${schema}.cod_collections c`);
    expect(sql).toContain(`tracking_number = '${tracking}'`);
    expect(sql).toContain('ORDER BY c.recorded_at, c.order_version');
    expect(sql).toContain('c.note IS NOT NULL');
    expect(sql).not.toMatch(/'note', c\.note\b|'voidReason', c\.void_reason\b/);
  });

  it('counts the active collections of the schema or of one Order', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('{"rows": 2, "sum": "632.00"}').mockReturnValueOnce('{"rows": 0, "sum": "0"}');
    expect(collectionTotal()).toEqual({ rows: 2, sum: '632.00' });
    expect(sqlOf(0)).toContain('c.voided_at IS NULL');
    expect(sqlOf(0)).not.toContain('tracking_number');
    expect(collectionTotal(tracking)).toEqual({ rows: 0, sum: '0.00' });
    expect(sqlOf(1)).toContain(`tracking_number = '${tracking}'`);
  });

  it('reads the pickup and Delivered instants of one Order', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('2026-12-10T09:30:15.250000Z').mockReturnValueOnce('2026-12-10T10:00:00.000000Z');
    expect(dispatchedAt(tracking)).toBe('2026-12-10T09:30:15.250000Z');
    expect(sqlOf(0)).toContain('o.dispatched_at');
    expect(deliveredAt(tracking)).toBe('2026-12-10T10:00:00.000000Z');
    expect(sqlOf(1)).toContain("c.to_status = 'DELIVERED'");
    expect(sqlOf(1)).toContain('ORDER BY c.order_version DESC LIMIT 1');
    vi.mocked(execFileSync).mockReturnValueOnce('');
    expect(() => deliveredAt(tracking)).toThrow('found no instant');
  });

  it('checks the Tracking Number and the schema before building SQL', () => {
    expect(() => collectionRows("MW-7K3Q-92XD'; DROP TABLE orders; --")).toThrow();
    expect(() => collectionTotal('mw-7k3q-92xd')).toThrow();
    expect(() => dispatchedAt('')).toThrow();
    expect(() => deliveredAt('x')).toThrow();
    vi.stubEnv(testSchemaVariable, 'public');
    expect(() => collectionRows(tracking)).toThrow();
    expect(() => collectionTotal()).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

describe('request matchers', () => {
  const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

  it('tells the record command from the void command, which shares its prefix', () => {
    expect(isCollectionRequest(at(`/api/staff/orders/${idA}/collection`), 'POST')).toBe(true);
    expect(isCollectionRequest(at(`/api/staff/orders/${idA}/collection/void`), 'POST')).toBe(false);
    expect(isVoidRequest(at(`/api/staff/orders/${idA}/collection/void`), 'POST')).toBe(true);
    expect(isVoidRequest(at(`/api/staff/orders/${idA}/collection`), 'POST')).toBe(false);
    expect(isCollectionRequest(at(`/api/staff/orders/${idA}/collection`), 'GET')).toBe(false);
    expect(isCollectionRequest(at(`/api/staff/orders/${idA}/collection`, 'http://example.test'), 'POST')).toBe(false);
    expect(isCollectionRequest(at(`/api/staff/orders/${idA}/confirm`), 'POST')).toBe(false);
    expect(isCollectionRequest(at('/api/staff/orders?collection=DUE&page=0'), 'GET')).toBe(false);
    expect(isCollectionCommand(at(`/api/staff/orders/${idA}/collection`), 'POST')).toBe(true);
    expect(isCollectionCommand(at(`/api/staff/orders/${idA}/collection/void`), 'POST')).toBe(true);
    expect(isCollectionCommand(at(`/api/staff/orders/${idA}`), 'GET')).toBe(false);
  });
});
