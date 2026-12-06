// @vitest-environment jsdom
import { act, createElement, useReducer } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserProfileCards } from '../src/admin/UserProfileCards';
import { UserRoleForm } from '../src/admin/UserRoleForm';
import { UserRolePage } from '../src/admin/UserRolePage';
import { createSessionClient } from '../src/lib/session';
import { useSession } from '../src/auth/SessionProvider';
import { apiRoutes, deferred, installFakeLocks, adminUser, sessionBody } from './fakeApi';
import { renderWithSession, requiredElement, settle, submitForm, unmountAll } from './renderWithSession';

installFakeLocks();
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/users', useParams: () => ({ userId: '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f' }) }));
afterEach(unmountAll);
const id = '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
const address = { id: '10203040-5060-4070-8090-102030405060', label: 'Home', recipientName: 'Demo Recipient',
  mobile: '01700000002', addressLine: 'House 2, Road 3', city: 'Dhaka', isDefault: true };
const detail = { id, username: 'demo.customer', fullName: 'Demo Customer', role: 'CUSTOMER', accountState: 'ACTIVE',
  createdAt: '2026-09-27T08:15:00Z', mobile: '01700000001',
  email: 'demo@example.test', dateOfBirth: '1995-02-28', profileVersion: 0, addresses: [address] };
function profileApi(routes: Parameters<typeof apiRoutes>[0] = {}) {
  return apiRoutes({ '/api/auth/refresh': () => Response.json(sessionBody('verified', adminUser)),
    [`/api/admin/users/${id}/profile`]: () => Response.json(detail),
    [`/api/admin/users/${id}/account-recovery`]: () => Response.json({ eligibility: 'ELIGIBLE', pendingCodeExpiresAt: null, checks: [] }),
    ...routes });
}
function region(page: HTMLElement, label: string) {
  return [...page.querySelectorAll<HTMLElement>('section[aria-labelledby]')].find((section) =>
    requiredElement(page, `#${section.getAttribute('aria-labelledby')}`).textContent === label)!;
}
describe('UserProfileCards', () => {
  it('renders the read-only profile and saved address in named cards', async () => {
    const api = profileApi();
    const page = await renderWithSession(createElement(UserProfileCards, { userId: id }), createSessionClient({ fetch: api.fetch })); await settle();
    expect(region(page, 'Profile')).toBeDefined();
    expect(region(page, 'Profile').textContent).toContain('Admin-only view');
    for (const value of ['Demo Customer', '01700000001', 'demo@example.test', '28 Feb 1995', 'Active'])
      expect(region(page, 'Profile').textContent).toContain(value);
    expect(region(page, 'Profile').textContent).not.toMatch(/Pending mobile|erified/);
    expect(region(page, 'Addresses').textContent).toContain('Home');
    expect(region(page, 'Addresses').textContent).toContain('House 2, Road 3, Dhaka');
    expect(region(page, 'Addresses').textContent).toContain('Demo Recipient · 01700000002');
    expect(region(page, 'Addresses').textContent).toContain('Default');
    expect(page.querySelector('input')).toBeNull();
    expect(page.querySelector('button')).toBeNull();
  });
});

describe('UserProfileCards recovery', () => {
  it('offers Try again for a generic failure and replaces it with fresh cards', async () => {
    let reads = 0;
    const api = profileApi({ [`/api/admin/users/${id}/profile`]: () => ++reads === 1
      ? Response.json({ code: 'INTERNAL_ERROR', message: 'private-server-text' }, { status: 500 }) : Response.json(detail) });
    const page = await renderWithSession(createElement(UserProfileCards, { userId: id }), createSessionClient({ fetch: api.fetch })); await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toContain('The request could not be completed.');
    expect(document.activeElement).not.toBe(page.querySelector('[role="alert"]'));
    expect(page.textContent).not.toContain('private-server-text');
    const retry = [...page.querySelectorAll('button')].find((button) => button.textContent === 'Try again');
    expect(retry).toBeDefined();
    await act(async () => retry?.click()); await settle();
    expect(reads).toBe(2);
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(region(page, 'Profile').textContent).toContain(detail.fullName);
  });
});

describe('UserProfileCards accepted states', () => {
  it.each([0, 1, 3])('renders %i saved addresses in server order', async (count) => {
    const addresses = Array.from({ length: count }, (_, index) => ({ ...address,
      id: ['10203040-5060-4070-8090-102030405060', '20304050-6070-4080-9010-203040506070', '30405060-7080-4090-1020-304050607080'][index],
      label: index === 0 ? null : `Place ${index}`, addressLine: `House ${index}`, isDefault: index === 1 }));
    const api = profileApi({ [`/api/admin/users/${id}/profile`]: () => Response.json({ ...detail, addresses }) });
    const page = await renderWithSession(createElement(UserProfileCards, { userId: id }), createSessionClient({ fetch: api.fetch })); await settle();
    const card = region(page, 'Addresses');
    expect(card.querySelectorAll('.address-card')).toHaveLength(count);
    expect([...card.querySelectorAll('.address-card')].map((item) => item.textContent?.match(/House \d/)?.[0]))
      .toEqual(Array.from({ length: count }, (_, index) => `House ${index}`));
    expect(card.textContent?.includes('Default')).toBe(count === 3);
    if (!count) expect(card.textContent).toContain('No saved addresses.');
  });
  it('shows nullable fields as Not provided', async () => {
    const api = profileApi({ [`/api/admin/users/${id}/profile`]: () => Response.json({ ...detail, fullName: null,
      email: null, dateOfBirth: null, accountState: 'CLOSURE_REQUESTED' }) });
    const page = await renderWithSession(createElement(UserProfileCards, { userId: id }), createSessionClient({ fetch: api.fetch })); await settle();
    const profile = region(page, 'Profile');
    expect([...profile.querySelectorAll('dd')].filter((item) => item.textContent === 'Not provided')).toHaveLength(3);
    expect(profile.textContent).not.toContain('erified');
    expect(profile.textContent).toContain('Closure requested');
  });
  it.each([false, true])('renders only the focused denial after ACCESS_DENIED (retry=%s)', async (retry) => {
    let reads = 0;
    const api = profileApi({ [`/api/admin/users/${id}/profile`]: () => Response.json({ code: retry && ++reads === 1 ? 'INTERNAL_ERROR' : 'ACCESS_DENIED' }, { status: retry && reads === 1 ? 500 : 403 }) });
    const page = await renderWithSession(createElement(UserProfileCards, { userId: id }), createSessionClient({ fetch: api.fetch })); await settle();
    if (retry) { await act(async () => requiredElement<HTMLButtonElement>(page, 'button').click()); await settle(); }
    const alert = requiredElement(page, '[role="alert"]');
    expect(alert.textContent).toBe('Only Admins can view profiles.');
    expect(document.activeElement).toBe(alert);
    expect(page.querySelector('section')).toBeNull();
    expect(page.querySelector('button')).toBeNull();
    for (const value of [detail.fullName, detail.mobile, detail.email, address.addressLine])
      expect(page.textContent).not.toContain(value);
  });
  it('shows the bounded not-found message without moving focus', async () => {
    const api = profileApi({ [`/api/admin/users/${id}/profile`]: () => Response.json({ code: 'NOT_FOUND' }, { status: 404 }) });
    const page = await renderWithSession(createElement(UserProfileCards, { userId: id }), createSessionClient({ fetch: api.fetch })); await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toBe('This user could not be found.');
    expect(document.activeElement).not.toBe(page.querySelector('[role="alert"]'));
    expect(page.querySelector('button')).toBeNull();
  });
  it('shows loading and ignores a late response for the previous id without depending on a React key', async () => {
    const first = deferred<Response>();
    const otherId = '20304050-6070-4080-9010-203040506070';
    const api = profileApi({ [`/api/admin/users/${id}/profile`]: () => first.promise,
      [`/api/admin/users/${otherId}/profile`]: () => Response.json({ ...detail, id: otherId, fullName: 'New Customer' }) });
    function NavigationHarness() {
      const [next, navigate] = useReducer(() => true, false);
      return createElement('div', null, createElement('button', { onClick: navigate }, 'Navigate'),
        createElement(UserProfileCards, { userId: next ? otherId : id }));
    }
    const page = await renderWithSession(createElement(NavigationHarness), createSessionClient({ fetch: api.fetch })); await settle();
    expect(requiredElement(page, '[role="status"]').textContent).toBe('Loading profile…');
    await act(async () => requiredElement<HTMLButtonElement>(page, 'button').click()); await settle();
    await act(async () => first.resolve(Response.json(detail))); await settle();
    expect(region(page, 'Profile').textContent).toContain('New Customer');
    expect(page.textContent).not.toContain('Demo Customer');
  });
});


const rolesDetail = { id, username: 'demo.customer', role: 'CUSTOMER', superAdmin: false,
  createdAt: detail.createdAt, rolesVersion: 0, self: false, assignableRoles: ['CUSTOMER', 'DELIVERY_PERSON', 'MODERATOR'], roleChanges: [] };
describe('UserRolePage profile composition', () => {
  it('places independently loaded Profile, Addresses and Account recovery cards above the existing Role section', async () => {
    const api = profileApi({ [`/api/admin/users/${id}`]: () => Response.json(rolesDetail) });
    const page = await renderWithSession(createElement(UserRolePage), createSessionClient({ fetch: api.fetch })); await settle();
    expect([...page.querySelectorAll('section h2')].map((heading) => heading.textContent))
      .toEqual(['Profile', 'Addresses', 'Account recovery', 'Role', 'Change history']);
    expect(api.paths().filter((path) => path.endsWith('/profile'))).toHaveLength(1);
    expect(api.paths().filter((path) => path.endsWith('/account-recovery'))).toHaveLength(1);
  });
});

describe('UserRoleForm profile-card lifecycle', () => {
  it('remounts cards exactly once after stale-update Reload and preserves the focused heading', async () => {
    let profileReads = 0;
    const api = profileApi({
      [`/api/admin/users/${id}`]: () => Response.json(rolesDetail),
      [`/api/admin/users/${id}/profile`]: () => { profileReads++; return Response.json(detail); },
      [`/api/admin/users/${id}/roles`]: () => Response.json({ code: 'STALE_UPDATE' }, { status: 409 }),
    });
    const page = await renderWithSession(createElement(UserRoleForm, { userId: id }, createElement(UserProfileCards, { userId: id })),
      createSessionClient({ fetch: api.fetch })); await settle();
    await act(async () => requiredElement<HTMLInputElement>(page, 'input[value="MODERATOR"]').click());
    await submitForm(page); await settle();
    expect(profileReads).toBe(1);
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Reload')?.click()); await settle();
    expect(profileReads).toBe(2);
    expect(region(page, 'Profile').textContent).toContain(detail.fullName);
    expect(document.activeElement).toBe(requiredElement(page, 'h1'));
  });
  it('keeps loaded profile cards beside the bounded failure after a refused role save', async () => {
    const api = profileApi({ [`/api/admin/users/${id}`]: () => Response.json(rolesDetail),
      [`/api/admin/users/${id}/roles`]: () => Response.json({ code: 'ROLE_CHANGE_REFUSED' }, { status: 409 }) });
    const page = await renderWithSession(createElement(UserRolePage), createSessionClient({ fetch: api.fetch })); await settle();
    await act(async () => requiredElement<HTMLInputElement>(page, 'input[value="MODERATOR"]').click());
    await submitForm(page); await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toBe('This role change is not allowed.');
    expect(region(page, 'Profile').textContent).toContain(detail.fullName);
    expect(api.paths().filter((path) => path.endsWith('/profile'))).toHaveLength(1);
  });
  it('never mounts profile cards when the role detail itself is denied', async () => {
    const api = profileApi({ [`/api/admin/users/${id}`]: () => Response.json({ code: 'ACCESS_DENIED' }, { status: 403 }) });
    const page = await renderWithSession(createElement(UserRolePage), createSessionClient({ fetch: api.fetch })); await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toBe('Only Admins can manage users.');
    expect(api.paths().filter((path) => path.endsWith('/profile'))).toHaveLength(0);
  });
});

function SignOutControl() {
  const { signOut } = useSession();
  return createElement('button', { id: 'test-sign-out', onClick: () => void signOut() }, 'Sign out');
}

describe('UserProfileCards sign-out privacy', () => {
  it.each([false, true])('hides profile data as sign-out starts and refuses late data (pending=%s)', async (pending) => {
    const logout = deferred<Response>();
    const profile = deferred<Response>();
    const api = profileApi({
      '/api/auth/logout': () => logout.promise,
      [`/api/admin/users/${id}/profile`]: () => pending ? profile.promise : Response.json(detail),
    });
    const page = await renderWithSession(createElement('div', null, createElement(SignOutControl),
      createElement(UserProfileCards, { userId: id })), createSessionClient({ fetch: api.fetch })); await settle();
    if (!pending) expect(region(page, 'Profile').textContent).toContain(detail.fullName);
    await act(async () => requiredElement<HTMLButtonElement>(page, '#test-sign-out').click()); await settle();
    try {
      expect(api.paths()).toContain('/api/auth/logout');
      expect(page.querySelector('section')).toBeNull();
      for (const value of [detail.fullName, detail.mobile, detail.email, address.addressLine])
        expect(page.textContent).not.toContain(value);
      await act(async () => profile.resolve(Response.json(detail))); await settle();
      expect(page.querySelector('section')).toBeNull();
      expect(page.querySelector('[role="status"]')).toBeNull();
      expect(page.textContent).not.toContain(detail.fullName);
    } finally {
      await act(async () => {
        profile.resolve(Response.json(detail));
        logout.resolve(new Response(null, { status: 204 }));
      }); await settle();
    }
  });
});
