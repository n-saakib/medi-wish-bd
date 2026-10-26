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
    ['', {}], ['   ', {}], [' demo.customer ', { username: 'demo.customer' }],
    ['01700000001', { mobile: '01700000001' }], [' Demo@Example.test ', { email: 'Demo@Example.test' }],
    ['1'.repeat(10), { username: '1'.repeat(10) }], ['a'.repeat(51), null],
    ['inside\ttab', null], ['inside\u0000null', null], ['\tdemo', null], ['demo\t', null],
    ['\u2028demo', null], ['demo\u2028', null], ['\u2029demo', null], ['demo\u2029', null],
    ['\t', null], ['\u2028', null], ['\u2029', null],
  ])('classifies only accepted raw search text (%j)', (text, expected) => {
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
    ['id', 'bad-id'], ['username', ''], ['username', 'a'.repeat(51)], ['fullName', 'a'.repeat(101)],
    ['fullName', 1], ['role', 'ROOT'], ['accountState', 'CLOSED'], ['createdAt', 'yesterday'],
  ])('rejects malformed summary %s', async (key, value) => {
    const { projectProfileSummary } = await import('../src/lib/adminProfiles');
    expect(projectProfileSummary({ ...summary, [key]: value })).toBeUndefined();
  });
  it.each(Object.keys(summary))('rejects a summary missing %s', async (key) => {
    const { projectProfileSummary } = await import('../src/lib/adminProfiles');
    expect(projectProfileSummary({ ...summary, [key]: undefined })).toBeUndefined();
  });
  it.each([
    { ...page, page: -1 }, { ...page, page: 0.5 }, { ...page, page: Number.MAX_SAFE_INTEGER + 1 },
    { ...page, size: 0 }, { ...page, size: 51 }, { ...page, size: '20' }, { ...page, totalItems: 0 },
    { ...page, totalItems: -1 }, { ...page, items: Array(21).fill(summary) }, { ...page, items: [{}] },
    { ...page, items: null },
    ...Object.keys(page).map((key) => ({ ...page, [key]: undefined })),
  ])('rejects malformed pages', async (body) => {
    const { projectProfilePage } = await import('../src/lib/adminProfiles');
    expect(projectProfilePage(body)).toBeUndefined();
  });
});

const address = { id: '10203040-5060-4070-8090-102030405060', label: 'Home', recipientName: 'Demo Recipient',
  mobile: '01700000002', addressLine: 'House 2, Road 3', city: 'Dhaka', isDefault: true };
const detail = { ...summary, mobile: '01700000001', mobileVerified: true, pendingMobile: '01700000003',
  email: 'demo@example.test', dateOfBirth: '1995-02-28', profileVersion: 0, addresses: [address] };

describe('full profile projection', () => {
  it('copies the read-only profile and address fields, omitting owner-only and secret extras', async () => {
    const { projectProfileDetail, projectProfileAddress } = await import('../src/lib/adminProfiles');
    expect(projectProfileAddress({ ...address, version: 7 })).toEqual(address);
    expect(projectProfileDetail({ ...detail, emailVerified: true, passwordHash: 'private',
      addresses: [{ ...address, version: 7 }] })).toEqual(detail);
  });
});

describe('full profile validation boundaries', () => {
  it.each(Object.keys(detail))('rejects detail missing %s', async (key) => {
    const { projectProfileDetail } = await import('../src/lib/adminProfiles');
    expect(projectProfileDetail({ ...detail, [key]: undefined })).toBeUndefined();
  });
  it.each([
    ['mobile', ''], ['mobile', 'a'.repeat(31)], ['mobileVerified', 1], ['pendingMobile', 'a'.repeat(31)],
    ['email', 'a'.repeat(321)], ['email', false], ['dateOfBirth', '1995-02-29'], ['dateOfBirth', '2024-13-01'],
    ['dateOfBirth', 'yesterday'], ['profileVersion', -1], ['profileVersion', 0.5],
    ['profileVersion', Number.MAX_SAFE_INTEGER + 1], ['addresses', null], ['addresses', [{}]],
    ['addresses', Array(4).fill(address)], ['addresses', [address, { ...address, id: summary.id }]],
    ['addresses', [address, { ...address, isDefault: false }]],
  ])('rejects invalid detail %s', async (key, value) => {
    const { projectProfileDetail } = await import('../src/lib/adminProfiles');
    expect(projectProfileDetail({ ...detail, [key]: value })).toBeUndefined();
  });
  it.each(Object.keys(address))('rejects address missing %s', async (key) => {
    const { projectProfileAddress } = await import('../src/lib/adminProfiles');
    expect(projectProfileAddress({ ...address, [key]: undefined })).toBeUndefined();
  });
  it.each([
    ['id', 'bad-id'], ['label', 'a'.repeat(41)], ['label', 2], ['recipientName', 'a'.repeat(101)],
    ['recipientName', ''], ['mobile', '0170000000x'], ['mobile', '0170000000'], ['mobile', '017000000001'],
    ['addressLine', 'a'.repeat(201)], ['city', 'a'.repeat(61)], ['city', ' Dhaka'], ['city', 'Dhaka '],
    ['city', 'New  City'], ['addressLine', 'a\tb'], ['recipientName', 'a\u2028b'], ['isDefault', 1],
  ])('rejects invalid address %s', async (key, value) => {
    const { projectProfileAddress } = await import('../src/lib/adminProfiles');
    expect(projectProfileAddress({ ...address, [key]: value })).toBeUndefined();
  });
  it('accepts legacy widths, nullable data, zero defaults and up to three ordered addresses', async () => {
    const { projectProfileDetail } = await import('../src/lib/adminProfiles');
    const body = { ...detail, username: 'a'.repeat(50), fullName: 'a'.repeat(100), mobile: 'm'.repeat(30),
      pendingMobile: 'p'.repeat(30), email: 'e'.repeat(320), accountState: 'CLOSURE_REQUESTED', dateOfBirth: '2000-02-29',
      addresses: [address, { ...address, id: summary.id, isDefault: false },
        { ...address, id: '20304050-6070-4080-9010-203040506070', label: null, isDefault: false }] };
    expect(projectProfileDetail(body)).toEqual(body);
    const nullable = { ...detail, fullName: null, pendingMobile: null, email: null, dateOfBirth: null, addresses: [] };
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
  it.each([['AUTHENTICATION_REQUIRED', 401], ['ACCESS_DENIED', 403], ['NOT_FOUND', 404]] as const)(
    'keeps only the bounded %s error from both endpoints', async (code, status) => {
      const { loadProfile, searchProfiles } = await import('../src/lib/adminProfiles');
      const session = sessionFor({ code, message: 'private-server-text', detail: 'private' }, status);
      await expect(searchProfiles(session, {})).rejects.toMatchObject({ code, status, message: '' });
      await expect(loadProfile(session, summary.id)).rejects.toMatchObject({ code, status, message: '' });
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
