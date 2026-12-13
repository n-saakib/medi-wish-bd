import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancellationRoutes, cancellationRow, changeKeys, cutoffAudit, cutoffValues, defaultCutoff, expectedOption,
  expectSetting, isCustomerCancelRequest, isCutoffReadRequest, isCutoffSaveRequest, isGuestCancelRequest,
  isStaffCancelRequest, missingCopyKeys, settingKeys, staffMayCancel,
} from './browser/cancellationSupport';
import { customerOrderStatuses } from './browser/orderHistorySupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// U-T1 (Ticket 38 e2e plan §7): the Ticket 38 specs trust these helpers to name the right copy, the exact §5 cell, a
// valid setting answer and the right requests. A wrong cell or a loose setting check would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const id = '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('copy', () => {
  it('finds every messages/en.json key the helpers read', () => {
    expect(missingCopyKeys()).toEqual([]);
  });
});

describe('the §5 matrix', () => {
  it('gives the exact option of every status under every cutoff', () => {
    const table = Object.fromEntries(cutoffValues.map((cutoff) => [cutoff,
      customerOrderStatuses.map((status) => expectedOption(status, cutoff))]));
    expect(table).toEqual({
      CONFIRMED: ['SELF_SERVICE', 'SUPPORT', 'SUPPORT', 'SUPPORT', 'SUPPORT', 'NONE', 'NONE', 'NONE'],
      READY_FOR_DELIVERY: ['SELF_SERVICE', 'SELF_SERVICE', 'SUPPORT', 'SUPPORT', 'SUPPORT', 'NONE', 'NONE', 'NONE'],
      OUT_FOR_DELIVERY: ['SELF_SERVICE', 'SELF_SERVICE', 'SELF_SERVICE', 'SUPPORT', 'SUPPORT', 'NONE', 'NONE', 'NONE'],
    });
    expect(defaultCutoff).toBe('READY_FOR_DELIVERY');
  });

  it('lets staff cancel exactly Placed, Confirmed and Ready', () => {
    expect(customerOrderStatuses.filter(staffMayCancel)).toEqual(['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY']);
  });
});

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
      ['lower case', { cutoff: 'confirmed', changes: [] }],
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
  it('reject a bad Tracking Number and a missing schema before any SQL', () => {
    expect(() => cancellationRow('MW-7K3Q-92XD\'; --')).toThrow();
    vi.unstubAllEnvs();
    expect(() => cancellationRow('MW-7K3Q-92XD')).toThrow();
    expect(() => cutoffAudit()).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });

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
});
