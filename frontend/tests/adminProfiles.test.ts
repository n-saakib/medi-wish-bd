import { type ResponseReader } from '../src/lib/api';
import type { SessionClient } from '../src/lib/session';

function sessionFor(body: unknown, status = 200) {
  const calls: [string, RequestInit][] = [];
  const authenticatedFetch: SessionClient['authenticatedFetch'] = async <T>(path: string, init: RequestInit, read: ResponseReader<T>) => {
    calls.push([path, init]);
    return read(Response.json(body, { status }));
  };
  return { authenticatedFetch, calls };
}
import { describe, expect, it } from 'vitest';
import { profileFilter } from '../src/lib/adminProfiles';

describe('profile filter', () => {
  it.each([
    ['spaces only', '   ', {}],
    ['a username between spaces', ' demo.customer ', { username: 'demo.customer' }],
    ['a mobile number', '01700000001', { mobile: '01700000001' }],
    ['an email address between spaces', ' Demo@Example.test ', { email: 'Demo@Example.test' }],
    ['ten digits, a username', '1'.repeat(10), { username: '1'.repeat(10) }],
    ['51 characters', 'a'.repeat(51), null],
    ['a tab before the text', '\tdemo', null],
    ['a line separator before the text', '\u2028demo', null],
    ['a paragraph separator before the text', '\u2029demo', null],
  ])('classifies only accepted raw search text: %s', (_, text, expected) => {
    expect(profileFilter(text)).toEqual(expected);
  });
});

const summary = { id: '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f', username: 'demo.customer', fullName: 'Demo Customer',
  role: 'CUSTOMER', accountState: 'ACTIVE', createdAt: '2026-09-27T08:15:00Z' };
const page = { items: [summary], page: 0, size: 20, totalItems: 1 };

describe('profile summary and page projections', () => {
  it('copies only documented summary and page fields, including nullable names', async () => {
    const { projectProfileSummary, projectProfilePage } = await import('../src/lib/adminProfiles');
    expect(projectProfileSummary({ ...summary, mobile: 'private', fullName: null })).toEqual({ ...summary, fullName: null });
    expect(projectProfilePage({ ...page, private: 'hidden', items: [{ ...summary, email: 'private' }] })).toEqual(page);
  });
  it.each([
    ['id', 'bad-id'], ['username', 'a'.repeat(51)], ['fullName', 'a'.repeat(101)],
    ['role', 'ROOT'], ['accountState', 'CLOSED'], ['createdAt', 'yesterday'],
  ])('rejects malformed summary %s', async (key, value) => {
    const { projectProfileSummary } = await import('../src/lib/adminProfiles');
    expect(projectProfileSummary({ ...summary, [key]: value })).toBeUndefined();
  });
  it.each([
    ['page -1', { ...page, page: -1 }],
    ['size 0', { ...page, size: 0 }],
    ['size 51', { ...page, size: 51 }],
    ['a text size', { ...page, size: '20' }],
    ['no total', { ...page, totalItems: undefined }],
    ['a total below the items', { ...page, totalItems: 0 }],
    ['more items than the size', { ...page, items: Array(21).fill(summary) }],
    ['a malformed item', { ...page, items: [{}] }],
    ['null items', { ...page, items: null }],
  ])('rejects malformed pages: %s', async (_, body) => {
    const { projectProfilePage } = await import('../src/lib/adminProfiles');
    expect(projectProfilePage(body)).toBeUndefined();
  });
});

const address = { id: '10203040-5060-4070-8090-102030405060', label: 'Home', recipientName: 'Demo Recipient',
  mobile: '01700000002', addressLine: 'House 2, Road 3', city: 'Dhaka', isDefault: true };
const detail = { ...summary, mobile: '01700000001',
  email: 'demo@example.test', dateOfBirth: '1995-02-28', profileVersion: 0, addresses: [address] };

describe('full profile projection', () => {
  it('copies the read-only profile and address fields, omitting owner-only and secret extras', async () => {
    const { projectProfileDetail, projectProfileAddress } = await import('../src/lib/adminProfiles');
    expect(projectProfileAddress({ ...address, version: 7 })).toEqual(address);
    expect(projectProfileDetail({ ...detail, mobileVerified: true, pendingMobile: '01700000003', emailVerified: true, passwordHash: 'private',
      addresses: [{ ...address, version: 7 }] })).toEqual(detail);
  });
});

describe('full profile validation boundaries', () => {
  it('rejects detail missing role', async () => {
    const { projectProfileDetail } = await import('../src/lib/adminProfiles');
    expect(projectProfileDetail({ ...detail, role: undefined })).toBeUndefined();
  });
  it.each([
    ['mobile', 'a'.repeat(31), '31 characters'],
    ['email', 'a'.repeat(321), '321 characters'],
    ['dateOfBirth', '1995-02-29', '29 February outside a leap year'],
    ['dateOfBirth', '2024-13-01', 'month 13'],
    ['profileVersion', -1, 'below zero'],
    ['profileVersion', Number.MAX_SAFE_INTEGER + 1, 'above the safe integers'],
    ['addresses', null, 'null'],
    ['addresses', [{}], 'a malformed address'],
    ['addresses', Array(4).fill(address), 'four addresses'],
    ['addresses', [address, { ...address, id: summary.id }], 'two defaults'],
    ['addresses', [address, { ...address, isDefault: false }], 'a repeated id'],
  ])('rejects invalid detail %s', async (key, value, label) => {
    const { projectProfileDetail } = await import('../src/lib/adminProfiles');
    expect(projectProfileDetail({ ...detail, [key]: value }), label).toBeUndefined();
  });
  it.each([
    ['id', 'bad-id', 'not an id'],
    ['label', 'a'.repeat(41), '41 characters'],
    ['recipientName', 'a'.repeat(101), '101 characters'],
    ['recipientName', 'a\u2028b', 'a line separator'],
    ['mobile', '0170000000x', 'a letter'],
    ['mobile', '0170000000', 'one digit short'],
    ['mobile', '017000000001', 'one digit long'],
    ['addressLine', 'a'.repeat(201), '201 characters'],
    ['addressLine', 'a\tb', 'a tab'],
    ['city', 'a'.repeat(61), '61 characters'],
    ['city', ' Dhaka', 'a leading space'],
    ['city', 'Dhaka ', 'a trailing space'],
    ['city', 'New  City', 'a double space'],
    ['isDefault', 1, 'a number'],
  ])('rejects invalid address %s', async (key, value, label) => {
    const { projectProfileAddress } = await import('../src/lib/adminProfiles');
    expect(projectProfileAddress({ ...address, [key]: value }), label).toBeUndefined();
  });
  it('accepts legacy widths, nullable data, zero defaults and up to three ordered addresses', async () => {
    const { projectProfileDetail } = await import('../src/lib/adminProfiles');
    const body = { ...detail, username: 'a'.repeat(50), fullName: 'a'.repeat(100), mobile: 'm'.repeat(30),
      email: 'e'.repeat(320), accountState: 'CLOSURE_REQUESTED', dateOfBirth: '2000-02-29',
      addresses: [address, { ...address, id: summary.id, isDefault: false },
        { ...address, id: '20304050-6070-4080-9010-203040506070', label: null, isDefault: false }] };
    expect(projectProfileDetail(body)).toEqual(body);
    const nullable = { ...detail, fullName: null, email: null, dateOfBirth: null, addresses: [] };
    expect(projectProfileDetail(nullable)).toEqual(nullable);
    expect(projectProfileDetail({ ...detail, addresses: [{ ...address, isDefault: false }] })?.addresses[0]?.isDefault).toBe(false);
  });
});

describe('Admin profile requests', () => {
  it('searches through a JSON body and loads only by UUID', async () => {
    const { searchProfiles, loadProfile } = await import('../src/lib/adminProfiles');

    const session = sessionFor(page);
    expect(await searchProfiles(session, { email: 'demo@example.test' }, 2)).toEqual(page);
    expect(session.calls[0]).toEqual(['/api/admin/users/profile-search', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: '{"email":"demo@example.test","page":2,"size":20}' }]);
    const loaded = sessionFor(detail);
    expect(await loadProfile(loaded, summary.id)).toEqual(detail);
    expect(loaded.calls[0]).toEqual([`/api/admin/users/${summary.id}/profile`, { method: 'GET' }]);
  });
});


describe('bounded profile request failures', () => {
  it('keeps only the bounded ACCESS_DENIED error from both endpoints', async () => {
    const { loadProfile, searchProfiles } = await import('../src/lib/adminProfiles');
    const session = sessionFor({ code: 'ACCESS_DENIED', message: 'private-server-text', detail: 'private' }, 403);
    const refused = { code: 'ACCESS_DENIED', status: 403, message: '' };
    await expect(searchProfiles(session, {})).rejects.toMatchObject(refused);
    await expect(loadProfile(session, summary.id)).rejects.toMatchObject(refused);
  });
  it('rejects invalid success bodies and malformed route ids without a request', async () => {
    const { loadProfile, searchProfiles } = await import('../src/lib/adminProfiles');
    const session = sessionFor({});
    await expect(loadProfile(session, 'demo.customer')).rejects.toMatchObject({ code: 'NOT_FOUND', status: 400 });
    expect(session.calls).toEqual([]);
    await expect(loadProfile(session, summary.id)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
    await expect(searchProfiles(session, {})).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });
});
