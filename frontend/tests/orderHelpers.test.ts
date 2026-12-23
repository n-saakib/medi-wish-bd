import { execFileSync } from 'node:child_process';
import type { APIResponse } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancellationFixture, countNoteCalls, countRequestCalls, forbiddenRequestKeys, isCancelRequestRequest,
  isCoordinationNoteRequest, requestKeysIn, shapeDifferences,
} from './browser/cancellationRequestSupport';
import {
  cancellationRoutes, cancellationRow, changeKeys, cutoffAudit, expectSetting, isCustomerCancelRequest,
  isCutoffReadRequest, isCutoffSaveRequest, isGuestCancelRequest, isStaffCancelRequest, settingKeys, storedStatus,
} from './browser/cancellationSupport';
import type { StoredOrder } from './browser/checkoutSupport';
import {
  cancellationOptionsFor, customerOrderStatuses, expectHistoryPage, expectOrderDetail, expectSameNotFound, holdsAny,
  isDetailRequest, isHistoryRequest, orderDetailKeys, orderHistoryCopy, revisedFigures,
} from './browser/orderHistorySupport';
import {
  expectedRevisedTotals, isRevisionRequest, revisedOutboxCount, storedRevisionNumber, takaPattern,
} from './browser/revisionSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// Unit tests of the Order browser helpers (cancellation, cancellation request, Customer history, revision): a shape
// check, a projection oracle, a matcher or a SQL reader that accepted a leak or a drift would let a real defect pass the
// specs. Each helper has its own top-level describe, so it can be deleted together with the helper.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

describe('cancellationRequestSupport', () => {
  const id = '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';

  describe('C1 fixture and shape check', () => {
    const fixture = cancellationFixture();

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

    it('finds the forbidden request keys at any depth and refuses text that is not JSON', () => {
      expect(forbiddenRequestKeys).toContain('cancellationRequest');
      expect(requestKeysIn(JSON.stringify({ a: [{ notes: [] }], b: { reason: 'x' } }))).toEqual(['notes', 'reason']);
      expect(requestKeysIn('')).toEqual([]);
      expect(() => requestKeysIn('not json')).toThrow('the answer is not JSON');
    });
  });

  describe('request matchers', () => {
    const at = (path: string, origin = apiUrl) => new URL(path, origin);

    it('count the calls of a page record by rebuilding each on the API origin', () => {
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
});

describe('cancellationSupport', () => {
  const schema = 'mw_browser_0123456789ab';
  const id = '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';

  beforeEach(() => {
    vi.stubEnv(testSchemaVariable, schema);
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '55433');
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  describe('expectSetting', () => {
    const change = (at: string, oldCutoff: string, newCutoff: string) => ({ at, oldCutoff, newCutoff, actor: 'admin.a' });
    const setting = { cutoff: 'CONFIRMED', changes: [
      change('2026-12-12T09:15:00.123456Z', 'OUT_FOR_DELIVERY', 'CONFIRMED'),
      change('2026-12-12T09:10:00Z', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY'),
    ] };

    it('accepts the §4.2 answer, the default with no changes and a deleted actor', () => {
      expect(settingKeys).toEqual(['changes', 'cutoff']);
      expect(changeKeys).toEqual(['actor', 'at', 'newCutoff', 'oldCutoff']);
      expect(expectSetting(setting).changes).toHaveLength(2);
      expect(expectSetting({ cutoff: 'READY_FOR_DELIVERY', changes: [] }).cutoff).toBe('READY_FOR_DELIVERY');
      expect(() => expectSetting({ ...setting, changes: [{ ...setting.changes[0], actor: null }, setting.changes[1]] }))
        .not.toThrow();
    });

    it('refuses drift in keys, values, order, chain and size', () => {
      const many = Array.from({ length: 21 }, (_, index) => change(`2026-12-12T09:${String(59 - index).padStart(2, '0')}:00Z`,
        index % 2 === 0 ? 'READY_FOR_DELIVERY' : 'CONFIRMED', index % 2 === 0 ? 'CONFIRMED' : 'READY_FOR_DELIVERY'));
      const cases: [string, unknown][] = [
        ['an extra key', { ...setting, updatedAt: '2026-12-12T09:15:00Z' }],
        ['a missing changes key', { cutoff: 'CONFIRMED' }],
        ['PLACED', { cutoff: 'PLACED', changes: [] }],
        ['an extra change key', { ...setting, changes: [{ ...setting.changes[0], requestId: 'r' }, setting.changes[1]] }],
        ['oldest first', { ...setting, changes: [...setting.changes].reverse() }],
        ['a broken chain', { ...setting, changes: [setting.changes[0], change('2026-12-12T09:10:00Z', 'READY_FOR_DELIVERY', 'CONFIRMED')] }],
        ['a same-value change', { cutoff: 'CONFIRMED', changes: [change('2026-12-12T09:15:00Z', 'CONFIRMED', 'CONFIRMED')] }],
        ['a newest change that is not the value', { ...setting, cutoff: 'READY_FOR_DELIVERY' }],
        ['a local time', { ...setting, changes: [{ ...setting.changes[0], at: '2026-12-12 09:15' }, setting.changes[1]] }],
        ['21 changes', { cutoff: 'CONFIRMED', changes: many }],
      ];
      for (const [what, body] of cases) {
        expect(() => expectSetting(body), what).toThrow();
      }
    });
  });

  describe('requests', () => {
    const url = (pathname: string, origin = apiUrl) => new URL(`${origin}${pathname}`);

    it('matches each cancel and the cutoff save and read, on the API origin only', () => {
      expect(isCustomerCancelRequest(url(cancellationRoutes.customerCancel(id)), 'POST')).toBe(true);
      expect(isCustomerCancelRequest(url(`/api/user/me/orders/${id}`), 'POST')).toBe(false);
      expect(isCustomerCancelRequest(url(cancellationRoutes.customerCancel(id), 'http://localhost:3115'), 'POST')).toBe(false);
      expect(isGuestCancelRequest(url(cancellationRoutes.guestCancel), 'POST')).toBe(true);
      expect(isGuestCancelRequest(url('/api/guest-orders/current'), 'POST')).toBe(false);
      expect(isStaffCancelRequest(url(cancellationRoutes.staffCancel(id)), 'POST')).toBe(true);
      expect(isStaffCancelRequest(url(cancellationRoutes.customerCancel(id)), 'POST')).toBe(false);
      expect(isCutoffSaveRequest(url(cancellationRoutes.cutoff), 'PUT')).toBe(true);
      expect(isCutoffSaveRequest(url(cancellationRoutes.cutoff), 'GET')).toBe(false);
      expect(isCutoffSaveRequest(url('/api/admin/settings/guest-password-email'), 'PUT')).toBe(false);
      expect(isCutoffReadRequest(url(cancellationRoutes.cutoff), 'GET')).toBe(true);
    });
  });

  describe('SQL readers', () => {
    it('read the CANCELLED row and the audit newest first from the schema', () => {
      const row = { fromStatus: 'PLACED', actor: null, byCustomer: true, note: null, hasRequestId: true, orderVersion: 1 };
      vi.mocked(execFileSync).mockReturnValue(JSON.stringify([row]));
      expect(cancellationRow('MW-7K3Q-92XD')).toEqual(row);
      const sql = (vi.mocked(execFileSync).mock.calls[0][2] as { input: string }).input;
      expect(sql).toContain(`${schema}.order_status_changes`);
      expect(sql).toContain('c.to_status = \'CANCELLED\'');
      vi.mocked(execFileSync).mockReturnValue(JSON.stringify([row, row]));
      expect(() => cancellationRow('MW-7K3Q-92XD'), 'two CANCELLED rows').toThrow();
      vi.mocked(execFileSync).mockReturnValue('[]');
      expect(cutoffAudit()).toEqual([]);
      expect((vi.mocked(execFileSync).mock.calls.at(-1)![2] as { input: string }).input)
        .toContain('ORDER BY c.occurred_at DESC, c.id DESC');
    });

    it('storedStatus refuses a value that is not a Tracking Number before any SQL', () => {
      expect(() => storedStatus('MW-7K3Q-92XD\'; --')).toThrow('storedStatus accepts only a Tracking Number');
      expect(execFileSync).not.toHaveBeenCalled();
    });
  });
});

describe('orderHistorySupport', () => {
  const idA = '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
  const idB = '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
  const item = (overrides: Record<string, unknown> = {}) => ({
    id: idA, trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', placedAt: '2026-12-06T09:15:30Z', total: '206.25',
    ...overrides,
  });
  const page = (items: unknown[], overrides: Record<string, unknown> = {}) => ({
    items, page: 0, size: 20, totalItems: items.length, ...overrides,
  });

  const stored: StoredOrder = {
    trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', paymentMethod: 'COD', customerUsername: 'synthetic.user',
    guestBindingHash: null, hasVerifier: false, argon2idVerifier: false, placementId: idB, hasFingerprint: true,
    recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'Synthetic House 1, Road 12', city: 'Dhaka',
    itemsTotal: '189.00', savingTotal: '6.00', deliveryFee: '17.25', originalTotal: '206.25', pricedOn: '2026-12-06',
    lines: [{
      lineNumber: 1, itemType: 'PRODUCT', itemId: idB, name: 'Cetrizol', genericName: null, saleUnit: 'Strip of 10',
      requireValidation: false, quantity: 2, sellingPrice: '30.00', mrp: '45.00', unitPrice: '27.00', unitSaving: '3.00',
      discountId: null, discountTargetType: null, discountKind: null, discountValue: null, lineTotal: '54.00',
    }],
    outbox: 1,
  };
  /** The Ticket 38 option a status admits under the default cutoff (§5), so a fixture of any status stays valid. */
  const defaultOption = (status: unknown) => ({ PLACED: 'SELF_SERVICE', CONFIRMED: 'SELF_SERVICE', READY_FOR_DELIVERY: 'SUPPORT',
    OUT_FOR_DELIVERY: 'SUPPORT', FAILED_DELIVERY: 'SUPPORT' } as Record<string, string>)[String(status)] ?? 'NONE';
  const detail = (overrides: Record<string, unknown> = {}) => ({
    id: idA, trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', cancellation: defaultOption(overrides.status ?? 'PLACED'),
    paymentMethod: 'COD', placedAt: '2026-12-06T09:15:30.123Z',
    lines: [{ name: 'Cetrizol', saleUnit: 'Strip of 10', quantity: 2, originalQuantity: 2, unitPrice: '27.00', lineTotal: '54.00' }],
    summary: { items: '189.00', saving: '6.00', deliveryFee: '17.25', total: '206.25', originalTotal: '206.25' },
    delivery: { recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'Synthetic House 1, Road 12', city: 'Dhaka' },
    payment: { paid: null, refunded: '0.00', canRequestRefund: false, refund: null },
    ...overrides,
  });
  const placed = { id: idA, placedAt: '2026-12-06T09:15:30.123Z' };

  function fakeResponse(status: number, body: unknown, headers: Record<string, string> = {}): APIResponse {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return {
      status: () => status, text: async () => text, json: async () => JSON.parse(text) as unknown,
      headers: () => ({ 'cache-control': 'no-store', 'x-request-id': 'request-1', ...headers }),
    } as unknown as APIResponse;
  }

  describe('expectHistoryPage', () => {
    it('accepts an exact page and orders instants by time, not by string', () => {
      // '…30.123Z' sorts before '…30Z' as a string but is the later instant, so it comes first.
      const body = page([item({ placedAt: '2026-12-06T09:15:30.123Z' }), item({ id: idB, placedAt: '2026-12-06T09:15:30Z' })]);
      expect(expectHistoryPage(body, { page: 0 })).toBe(body);
      expect(() => expectHistoryPage(page([item({ placedAt: '2026-12-06T09:15:30Z' }),
        item({ id: idB, placedAt: '2026-12-06T09:15:30.123Z' })]), { page: 0 })).toThrow();
      expect(() => expectHistoryPage(page([item({ id: idA }), item({ id: idB })]), { page: 0 })).not.toThrow();
      expect(() => expectHistoryPage(page([item({ id: idB }), item({ id: idA })]), { page: 0 })).toThrow();
    });

    it('refuses a wrong page, size, extra key, bad item and a nested forbidden key', () => {
      expect(() => expectHistoryPage(page([item()]), { page: 1 })).toThrow();
      expect(() => expectHistoryPage(page([item()], { size: 50 }), { page: 0 })).toThrow();
      expect(() => expectHistoryPage({ ...page([item()]), next: 1 }, { page: 0 })).toThrow();
      expect(() => expectHistoryPage(page(Array.from({ length: 21 }, () => item())), { page: 0 })).toThrow();
      for (const bad of [{ id: idA.toUpperCase() }, { trackingNumber: 'MW-7K3Q-92XI' }, { status: 'SHIPPED' },
        { total: '206.2' }, { placedAt: 'yesterday' }]) {
        expect(() => expectHistoryPage(page([item(bad)]), { page: 0 }), JSON.stringify(bad)).toThrow();
      }
      expect(() => expectHistoryPage(page([{ ...item(), actions: [] }]), { page: 0 })).toThrow();
      const body = page([item({ status: 'CONFIRMED' }), item({ id: idB, placedAt: '2026-12-06T09:15:29Z' })]);
      expect(expectHistoryPage(body, { page: 0 }).items[0].status).toBe('CONFIRMED');
      for (const status of ['SHIPPED', 'confirmed', 'cancelled', 'delivered', 'FAILED', null]) {
        expect(() => expectHistoryPage(page([item({ status })]), { page: 0 }), String(status)).toThrow();
      }
      expect(orderHistoryCopy.statusConfirmed).toBe('Confirmed');
    });
  });

  describe('Ticket 34: Confirmed Orders in the Customer projection', () => {
    it('accepts a CONFIRMED detail only when the database holds CONFIRMED', () => {
      expect(expectOrderDetail(detail({ status: 'CONFIRMED' }), { ...stored, status: 'CONFIRMED' }, placed).status)
        .toBe('CONFIRMED');
      expect(() => expectOrderDetail(detail({ status: 'CONFIRMED' }), stored, placed)).toThrow();
      expect(() => expectOrderDetail(detail(), { ...stored, status: 'CONFIRMED' }, placed)).toThrow();
      expect(expectHistoryPage(page([item({ status: 'CANCELLED' })]), { page: 0 }).items[0].status).toBe('CANCELLED');
      const cancelled = { ...stored, status: 'CANCELLED' };
      expect(expectOrderDetail(detail({ status: 'CANCELLED' }), cancelled, placed).status).toBe('CANCELLED');
      expect(() => expectOrderDetail(detail({ status: 'CANCELLED' }), stored, placed)).toThrow();
      expect(() => expectOrderDetail(detail(), cancelled, placed)).toThrow();
      expect(customerOrderStatuses).toEqual(['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY',
        'DELIVERED', 'RETURNED', 'CANCELLED']);
      for (const status of ['FAILED_DELIVERY', 'DELIVERED', 'RETURNED']) {
        expect(expectHistoryPage(page([item({ status })]), { page: 0 }).items[0].status).toBe(status);
        expect(expectOrderDetail(detail({ status }), { ...stored, status }, placed).status).toBe(status);
        expect(() => expectOrderDetail(detail({ status }), stored, placed), status).toThrow();
        expect(() => expectOrderDetail(detail(), { ...stored, status }, placed), status).toThrow();
      }
    });
  });

  describe('expectOrderDetail', () => {
    it('refuses any drift from the snapshot, an extra key or an internal field', () => {
      expect(expectOrderDetail(detail(), stored, placed).summary.total).toBe('206.25');
      expect(orderDetailKeys).toContain('cancellation');
      expect(orderDetailKeys).not.toContain('version');
      expect(() => expectOrderDetail(detail({ id: idB }), stored, placed)).toThrow();
      expect(() => expectOrderDetail(detail({ placedAt: '2026-12-06T09:15:30Z' }), stored, placed)).toThrow();
      expect(() => expectOrderDetail(detail({ lines: [{ ...detail().lines[0], name: 'Renamed' }] }), stored, placed)).toThrow();
      expect(() => expectOrderDetail(detail({ summary: { ...detail().summary, saving: '0.00' } }), stored, placed)).toThrow();
      expect(() => expectOrderDetail(detail({ delivery: { ...detail().delivery, city: 'Khulna' } }), stored, placed)).toThrow();
      expect(() => expectOrderDetail({ ...detail(), actions: [] }, stored, placed)).toThrow();
      expect(() => expectOrderDetail(detail({ lines: [{ ...detail().lines[0], mrp: '45.00' }] }), stored, placed)).toThrow();
    });

    it('Ticket 39: accepts the revised line and summary against the accepted snapshot, and refuses the old figures', () => {
      // One line of 2 at 27.00 (saving 3.00) lowered to 1: line 27.00, items 27.00, saving 3.00, total 44.25.
      const revised = detail({
        lines: [{ ...detail().lines[0], quantity: 1, lineTotal: '27.00' }],
        summary: { items: '27.00', saving: '3.00', deliveryFee: '17.25', total: '44.25', originalTotal: '206.25' },
      });
      expect(expectOrderDetail(revised, stored, { ...placed, quantities: [1] }).summary.total).toBe('44.25');
      expect(() => expectOrderDetail(revised, stored, placed), 'no revision was expected').toThrow();
      expect(() => expectOrderDetail(detail(), stored, { ...placed, quantities: [1] }), 'a revision was expected').toThrow();
      expect(() => expectOrderDetail(detail({ lines: [{ ...detail().lines[0], originalQuantity: 1 }] }), stored, placed)).toThrow();
      expect(revisedFigures(stored, [2]).total).toBe('206.25');
      expect(revisedFigures(stored, [0])).toMatchObject({ lineTotals: ['0.00'], items: '0.00', saving: '0.00', total: '17.25' });
    });
  });

  describe('expectSameNotFound', () => {
    const notFound = (requestId: string) => fakeResponse(404,
      { code: 'NOT_FOUND', message: 'The requested resource was not found.', requestId }, { 'x-request-id': requestId });

    it('refuses a different body, a 200 or a private value in the text', async () => {
      await expect(expectSameNotFound([notFound('r1'), notFound('r2')], ['MW-7K3Q-92XD'])).resolves.toBeUndefined();
      const other = fakeResponse(404, { code: 'NOT_FOUND', message: 'Order missing.', requestId: 'r3' }, { 'x-request-id': 'r3' });
      await expect(expectSameNotFound([notFound('r1'), other], [])).rejects.toThrow();
      await expect(expectSameNotFound([notFound('r1'), fakeResponse(200, detail())], [])).rejects.toThrow();
      await expect(expectSameNotFound([notFound('MW-7K3Q-92XD')], ['MW-7K3Q-92XD'])).rejects.toThrow();
    });
  });

  describe('request matchers and waiters', () => {
    const at = (path: string, origin = apiUrl) => new URL(`${origin}${path}`);

    it('tells the list from the detail route on the API origin, GET only', () => {
      expect(isHistoryRequest(at('/api/user/me/orders'), 'GET')).toBe(true);
      expect(isHistoryRequest(at('/api/user/me/orders?page=1'), 'GET')).toBe(true);
      expect(isHistoryRequest(at(`/api/user/me/orders/${idA}`), 'GET')).toBe(false);
      expect(isHistoryRequest(at('/api/user/me/orders'), 'POST')).toBe(false);
      expect(isHistoryRequest(at('/api/user/me/orders', 'http://example.test'), 'GET')).toBe(false);
      expect(isDetailRequest(at(`/api/user/me/orders/${idA}`), 'GET')).toBe(true);
      expect(isDetailRequest(at('/api/user/me/orders/not-a-uuid'), 'GET')).toBe(true);
      expect(isDetailRequest(at('/api/user/me/orders'), 'GET')).toBe(false);
      expect(isDetailRequest(at(`/api/user/me/orders/${idA}/lines`), 'GET')).toBe(false);
    });

    it('finds any of the values in a text', () => {
      expect(holdsAny('/account/orders/x', ['x', 'y'])).toBe(true);
      expect(holdsAny('/account/orders', ['MW-7K3Q-92XD'])).toBe(false);
      expect(holdsAny('anything', [])).toBe(false);
    });
  });

  describe('Ticket 38: cancellation in the Customer projection', () => {
    it('admits only the options of the status under some cutoff and the exact option when asked', () => {
      expect(customerOrderStatuses.map((status) => cancellationOptionsFor(status))).toEqual([['SELF_SERVICE'],
        ['SELF_SERVICE', 'SUPPORT'], ['SELF_SERVICE', 'SUPPORT'], ['SUPPORT', 'REQUESTED'], ['SUPPORT', 'REQUESTED'], ['NONE'],
        ['NONE'], ['NONE']]);
      expect(expectOrderDetail(detail(), stored, { ...placed, cancellation: 'SELF_SERVICE' }).cancellation).toBe('SELF_SERVICE');
      const confirmed = { ...stored, status: 'CONFIRMED' };
      expect(expectOrderDetail(detail({ status: 'CONFIRMED', cancellation: 'SUPPORT' }), confirmed, placed).cancellation)
        .toBe('SUPPORT');
      const cases: [string, unknown, StoredOrder][] = [
        ['support on a Placed Order', detail({ cancellation: 'SUPPORT' }), stored],
        ['none on a Placed Order', detail({ cancellation: 'NONE' }), stored],
        ['self-service on a Cancelled Order', detail({ status: 'CANCELLED', cancellation: 'SELF_SERVICE' }),
          { ...stored, status: 'CANCELLED' }],
        ['self-service on an Out Order', detail({ status: 'OUT_FOR_DELIVERY', cancellation: 'SELF_SERVICE' }),
          { ...stored, status: 'OUT_FOR_DELIVERY' }],
        ['an unknown option', detail({ cancellation: 'ALLOWED' }), stored],
        ['a missing cancellation', (() => { const rest: Record<string, unknown> = detail(); delete rest.cancellation; return rest; })(), stored],
        ['a version key', detail({ version: 1 }), stored],
      ];
      for (const [what, body, order] of cases) {
        expect(() => expectOrderDetail(body, order, placed), what).toThrow();
      }
      expect(() => expectOrderDetail(detail(), stored, { ...placed, cancellation: 'SUPPORT' }), 'another exact option').toThrow();
    });
  });
});

describe('revisionSupport', () => {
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

  describe('expectedRevisedTotals', () => {
    it('reduces by the accepted unit price and keeps the delivery fee', () => {
      expect(expectedRevisedTotals(stored, [2, 1])).toEqual({
        lineTotals: ['54.00', '19.00'], originalLineTotals: ['81.00', '19.00'], items: '73.00', saving: '6.00',
        deliveryFee: '17.25', total: '90.25', originalTotal: '117.25',
      });
      expect(expectedRevisedTotals(stored, [3, 1])).toMatchObject({
        items: '100.00', saving: '9.00', total: '117.25', originalTotal: '117.25', lineTotals: ['81.00', '19.00'],
      });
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

  describe('SQL readers', () => {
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
});
