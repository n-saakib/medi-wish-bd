import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredOrder } from './browser/checkoutSupport';
import {
  expectedRevisedTotals, isRevisionRequest, missingCopyKeys, newTotalPattern, noteMaxLength, originallyPattern,
  revisedOutboxCount, revisionBody, revisionCopyKeys, revisionLines, revisionRoutes, revisionRows, savePattern,
  storedRevisionNumber, syntheticAgreementNote, takaPattern,
} from './browser/revisionSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// U-T1 (Ticket 39 e2e plan section 7): the Ticket 39 specs trust these helpers to read the right copy, to compute the
// revised totals from the accepted snapshot, to refuse an unsafe Tracking Number before it reaches SQL and to match
// only the revision request. A wrong oracle or a loose matcher would let a real defect pass.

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

/** The e2e plan's section 4 Order: pack x 3 at an accepted 27.00 (saving 3.00) and plain x 1 at 19.00, fee 17.25. */
const stored = {
  trackingNumber: tracking, itemsTotal: '100.00', savingTotal: '9.00', deliveryFee: '17.25', originalTotal: '117.25',
  lines: [
    { lineNumber: 1, quantity: 3, unitPrice: '27.00', unitSaving: '3.00', lineTotal: '81.00' },
    { lineNumber: 2, quantity: 1, unitPrice: '19.00', unitSaving: '0.00', lineTotal: '19.00' },
  ],
} as unknown as StoredOrder;

describe('copy', () => {
  it('lists every namespace the helpers read', () => {
    expect(Object.keys(revisionCopyKeys)).toEqual(['staffOrders', 'manualReview', 'orders', 'customerMessages', 'delivery']);
  });

  it('finds every messages/en.json key the helpers read (red until Ticket 39 adds its C17 keys)', () => {
    expect(missingCopyKeys()).toEqual([]);
  });
});

describe('expectedRevisedTotals', () => {
  it('keeps the placed figures for the placed quantities', () => {
    expect(expectedRevisedTotals(stored, [3, 1])).toMatchObject({
      items: '100.00', saving: '9.00', total: '117.25', originalTotal: '117.25', lineTotals: ['81.00', '19.00'],
    });
  });

  it('reduces by the accepted unit price and keeps the delivery fee', () => {
    expect(expectedRevisedTotals(stored, [2, 1])).toEqual({
      lineTotals: ['54.00', '19.00'], originalLineTotals: ['81.00', '19.00'], items: '73.00', saving: '6.00',
      deliveryFee: '17.25', total: '90.25', originalTotal: '117.25',
    });
  });

  it('takes a removed line to 0.00 and the saving with it', () => {
    expect(expectedRevisedTotals(stored, [0, 1])).toMatchObject({
      lineTotals: ['0.00', '19.00'], items: '19.00', saving: '0.00', total: '36.25',
    });
    expect(expectedRevisedTotals(stored, [1, 0])).toMatchObject({ items: '27.00', saving: '3.00', total: '44.25' });
  });

  it('never rounds: paise stay whole minor units', () => {
    const odd = { ...stored, deliveryFee: '17.25',
      lines: [{ lineNumber: 1, quantity: 9, unitPrice: '0.07', unitSaving: '0.01', lineTotal: '0.63' }] } as unknown as StoredOrder;
    expect(expectedRevisedTotals(odd, [7])).toMatchObject({ items: '0.49', saving: '0.07', total: '17.74' });
  });

  it('refuses a quantity list that does not match the lines', () => {
    expect(() => expectedRevisedTotals(stored, [1])).toThrow();
  });
});

describe('contract', () => {
  it('names the revise route by Order id and the body exactly as plan 4.1', () => {
    expect(revisionRoutes.revise(id)).toBe(`/api/staff/orders/${id}/revise`);
    expect(Object.keys(revisionBody(7, [{ line: 1, quantity: 2 }], 'x'))).toEqual(['version', 'changes', 'note']);
    expect(noteMaxLength).toBe(500);
  });

  it('writes a distinctive synthetic note that fits the rule and differs per call', () => {
    const [a, b] = [syntheticAgreementNote(), syntheticAgreementNote()];
    expect(a.length).toBeGreaterThan(0);
    expect(a.length).toBeLessThanOrEqual(noteMaxLength);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^Synthetic agreement /);
  });

  it('builds the placement lines of the four fixture Orders from the three Products', () => {
    const products = { categoryId: 'c', pack: { id: 'p1' }, flagged: { id: 'f1' }, plain: { id: 'l1' } } as never;
    expect(revisionLines('threePack', products)).toEqual([{ productId: 'p1', quantity: 3 }, { productId: 'l1', quantity: 1 }]);
    expect(revisionLines('twoPackOnePlain', products)).toEqual([{ productId: 'p1', quantity: 2 }, { productId: 'l1', quantity: 1 }]);
    expect(revisionLines('flaggedTwoPackTwo', products)).toEqual([{ productId: 'f1', quantity: 2 }, { productId: 'p1', quantity: 2 }]);
    expect(revisionLines('plainThree', products)).toEqual([{ productId: 'l1', quantity: 3 }]);
  });
});

describe('text patterns', () => {
  it('prints taka with or without a space and thousands separators', () => {
    const pattern = new RegExp(`^${takaPattern('1234.50')}$`);
    expect(pattern.test('৳1,234.50')).toBe(true);
    expect(pattern.test('৳ 1,234.50')).toBe(true);
    expect(pattern.test('৳1,234.05')).toBe(false);
    expect(pattern.test('৳1,2345.50')).toBe(false);
  });
});

describe('copy-dependent patterns', () => {
  // These read the C17 keys, so they stay red until the copy exists; with the assumed arguments they must hold.
  it('matches the new-total line, the Originally line and the save button for their arguments only', () => {
    expect(() => newTotalPattern('90.25', '117.25')).not.toThrow();
    expect(() => originallyPattern('117.25')).not.toThrow();
    expect(savePattern().test('Save revision v2')).toBe(true);
    expect(savePattern().test('Save')).toBe(false);
  });
});

describe('SQL readers', () => {
  it('refuse a Tracking Number that is not one before any SQL runs', () => {
    for (const bad of ['MW-7K3Q-92XD\'; --', 'mw-7k3q-92xd', '', 'MW-7K3Q']) {
      expect(() => revisionRows(bad), bad).toThrow();
      expect(() => storedRevisionNumber(bad), bad).toThrow();
      expect(() => revisedOutboxCount(bad), bad).toThrow();
    }
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('read the revision records of one Order, oldest first, through the schema and the Tracking Number', () => {
    const row = { revision: 2, orderVersion: 3, items: '73.00', saving: '6.00', deliveryFee: '17.25', total: '90.25',
      noteLength: 20, actor: 'moderator.m', occurredAt: '2026-12-13T09:00:00.000001Z', hasRequestId: true,
      lines: [{ line: 1, previousQuantity: 3, quantity: 2, lineTotal: '54.00' }] };
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify([row]));
    expect(revisionRows(tracking)).toEqual([row]);
    const sql = (vi.mocked(execFileSync).mock.calls[0][2] as { input: string }).input;
    expect(sql).toContain(`${schema}.order_revisions`);
    expect(sql).toContain(`'${tracking}'`);
    expect(sql, 'the note is read as a length only').toContain('char_length(r.note)');
    expect(sql.replace('char_length(r.note)', '')).not.toContain('r.note');
    vi.mocked(execFileSync).mockReturnValue('');
    expect(revisionRows(tracking), 'no record').toEqual([]);
  });

  it('read the revision number and the revised outbox count as integers only', () => {
    vi.mocked(execFileSync).mockReturnValue('3');
    expect(storedRevisionNumber(tracking)).toBe(3);
    expect(revisedOutboxCount(tracking)).toBe(3);
    vi.mocked(execFileSync).mockReturnValue('');
    expect(() => storedRevisionNumber(tracking)).toThrow();
    expect(() => revisedOutboxCount(tracking)).toThrow();
  });
});

describe('request matcher', () => {
  const at = (path: string, origin = apiUrl) => new URL(path, origin);

  it('matches the revise POST on the API origin only', () => {
    expect(isRevisionRequest(at(`/api/staff/orders/${id}/revise`), 'POST')).toBe(true);
    expect(isRevisionRequest(at(`/api/staff/orders/${id}/revise`), 'GET')).toBe(false);
    expect(isRevisionRequest(at(`/api/staff/orders/${id}/cancel`), 'POST')).toBe(false);
    expect(isRevisionRequest(at(`/api/staff/orders/${id}/revise/x`), 'POST')).toBe(false);
    expect(isRevisionRequest(at(`/api/staff/orders/${id}/revise`, 'http://example.test'), 'POST')).toBe(false);
  });
});
