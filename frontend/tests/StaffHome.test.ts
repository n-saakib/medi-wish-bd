// @vitest-environment jsdom

import { act, createElement, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionClient } from '../src/lib/session';
import { projectStaffAccess } from '../src/lib/staff';
import { StaffHeader } from '../src/shell/StaffHeader';
import { StaffHome } from '../src/staff/StaffHome';
import { adminUser, apiRoutes, deferred, installFakeLocks, sessionBody, signedInUser } from './fakeApi';
import type { SessionUser } from '../src/lib/session';
import { renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

// jsdom has no Web Locks; the fake gives the real session client the cross-tab lock a secure context has.
installFakeLocks();

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/staff' }));

beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

const adminAccess = { username: 'owner.admin', roles: ['ADMIN'], superAdmin: true };

type Route = Parameters<typeof apiRoutes>[0][string];

/**
 * Mounts the staff page with a real session client whose refresh cookie restores a session for `user` (an Admin by
 * default); the page's own `GET /api/staff/me` answers `page`.
 */
async function renderStaffHome({ page: pageRoute = () => Response.json(adminAccess), user = adminUser }:
  { page?: Route; user?: SessionUser } = {}) {
  const api = apiRoutes({
    '/api/auth/refresh': () => Response.json(sessionBody('access-staff', user)),
    '/api/staff/me': pageRoute,
    '/api/auth/logout': () => new Response(null, { status: 204 }),
  });
  const page = await renderWithSession(createElement(Fragment, null, createElement(StaffHeader), createElement(StaffHome)),
    createSessionClient({ fetch: api.fetch }));
  await settle();
  return { api, page };
}

describe('StaffHome', () => {
  it('shows a checking status until staff access loads, then the verified access', async () => {
    const access = deferred<Response>();
    const { api, page } = await renderStaffHome({ page: () => access.promise });

    expect(requiredElement(page, '[role="status"]').textContent).toBe('Checking your staff access…');
    expect(page.querySelector('h1')).toBeNull();

    await act(async () => access.resolve(Response.json(adminAccess)));
    await settle();

    expect(requiredElement(page, 'h1').textContent).toBe('Staff access verified');
    expect([...page.querySelectorAll('dt')].map((term) => term.textContent)).toEqual(['Username', 'Roles']);
    expect([...page.querySelectorAll('dd')].map((value) => value.textContent)).toEqual(['owner.admin', 'Admin']);
    expect(requiredElement(page, '.chip').textContent).toBe('Super Admin');
    expect(api.requests.at(-1)?.headers.get('Authorization')).toBe('Bearer access-staff');
    expect(router.replace).not.toHaveBeenCalled();
    expect(requiredElement(page, 'a[href="/staff/discounts"]').textContent).toBe('Discounts');
    expect(requiredElement(page, 'a[href="/admin/users"]').textContent).toBe('Users and roles');
    expect(requiredElement(page, 'nav').getAttribute('aria-label')).toBe('Staff pages');
  });

  it('focuses the heading when the page arrives with nothing focused, and leaves a focused control alone', async () => {
    const access = deferred<Response>();
    const { page } = await renderStaffHome({ page: () => access.promise });
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => access.resolve(Response.json(adminAccess)));
    await settle();
    expect(document.activeElement).toBe(requiredElement(page, 'h1'));

    await unmountAll();
    const later = deferred<Response>();
    const { page: second } = await renderStaffHome({ page: () => later.promise });
    const signOut = requiredElement<HTMLButtonElement>(second, 'header button[aria-label="Sign out"]');
    signOut.focus();
    await act(async () => later.resolve(Response.json(adminAccess)));
    await settle();
    expect(document.activeElement).toBe(signOut);
  });

  it('shows no Super Admin label for another staff member', async () => {
    const { page } = await renderStaffHome({
      page: () => Response.json({ username: 'mod.one', roles: ['MODERATOR'], superAdmin: false }),
    });

    expect(requiredElement(page, 'dd:last-of-type').textContent).toBe('Moderator');
    expect(page.textContent).not.toContain('Super Admin');
    expect(page.querySelector('a[href="/staff/discounts"]')).toBeNull();
  });

  it.each([
    ['a server failure', { code: 'INTERNAL_ERROR', message: 'server text' }, 500, 'The request could not be completed.'],
    ['a malformed body', { username: 'owner.admin', roles: 'ADMIN', superAdmin: true }, 200, 'The service returned an invalid response.'],
  ])('shows one focused alert for %s', async (_, body, status, copy) => {
    const { page } = await renderStaffHome({ page: () => Response.json(body, { status }) });

    const alert = requiredElement(page, '[role="alert"]');
    expect(alert.textContent).toBe(copy);
    expect(document.activeElement).toBe(alert);
    expect(page.querySelector('h1')).toBeNull();
  });

  it.each([['CUSTOMER'], ['DELIVERY_PERSON']] as const)('sends a %s session to /account without asking for staff access',
    async (role) => {
      const { api } = await renderStaffHome({ user: { ...signedInUser, role } });

      expect(router.replace).toHaveBeenCalledWith('/account');
      expect(api.paths()).not.toContain('/api/staff/me');
    });

  it('signs out from the staff header and returns to sign-in', async () => {
    const { api, page } = await renderStaffHome();
    const signOut = requiredElement<HTMLButtonElement>(page, 'header button[aria-label="Sign out"]');
    expect(signOut.getAttribute('aria-label')).toBe('Sign out');

    await act(async () => signOut.click());
    await settle();

    expect(api.paths()).toContain('/api/auth/logout');
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
    expect(page.querySelector('header button[aria-label="Sign out"]')).toBeNull();
  });
});

describe('projectStaffAccess', () => {
  it('keeps only the username, roles and Super Admin flag', () => {
    expect(projectStaffAccess({ ...adminAccess, mobile: '01700000000' })).toEqual(adminAccess);
  });

  it.each([
    ['no roles', { ...adminAccess, roles: [] }],
    ['multiple roles', { ...adminAccess, roles: ['ADMIN', 'CUSTOMER'] }],
    ['Super Admin without Admin', { ...adminAccess, roles: ['MODERATOR'] }],
    ['unknown role', { ...adminAccess, roles: ['ROOT'] }],
    ['a malformed role', { ...adminAccess, roles: ['admin'] }],
    ['a non-boolean Super Admin flag', { ...adminAccess, superAdmin: 'true' }],
    ['an oversized username', { ...adminAccess, username: 'x'.repeat(51) }],
    ['no body', null],
  ])('rejects a body with %s', (_, body) => {
    expect(projectStaffAccess(body)).toBeUndefined();
  });
});


it.each(['ADMIN', 'MODERATOR'])('links the catalog pages for %s', async (role) => {
  const { page } = await renderStaffHome({
    page: () => Response.json({ username: 'synthetic.staff', roles: [role], superAdmin: false }),
  });
  expect([...page.querySelectorAll('nav a')].map((link) => link.getAttribute('href')))
    .toEqual(expect.arrayContaining(['/staff/products', '/staff/categories']));
});

it.each(['ADMIN', 'MODERATOR'])('lists Dashboard first, then Orders and Guest orders for %s, and the staff header has no Orders link (U-F5, U-48-F3)', async (role) => {
  const { page } = await renderStaffHome({
    page: () => Response.json({ username: 'synthetic.staff', roles: [role], superAdmin: false }),
  });
  const links = [...page.querySelectorAll('nav[aria-label="Staff pages"] a')];
  expect(links[0].getAttribute('href')).toBe('/staff/dashboard');
  expect(links[0].textContent).toBe('Dashboard');
  expect(links[1].getAttribute('href')).toBe('/staff/orders');
  expect(links[1].textContent).toBe('Orders');
  expect(links[2].getAttribute('href')).toBe('/staff/guest-orders');
  expect(links[2].textContent).toBe('Guest orders');
  expect(links.filter((link) => link.getAttribute('href') === '/staff/dashboard')).toHaveLength(1);
  expect(links.some((link) => link.getAttribute('href') === '/admin/users')).toBe(role === 'ADMIN');
  expect([...page.querySelectorAll('header a')].map((link) => link.textContent)).not.toContain('Orders');
  expect([...page.querySelectorAll('header a')].map((link) => link.textContent)).not.toContain('Dashboard');
});
it.each(['ADMIN', 'MODERATOR'])('links Reports for %s right after Guest orders (U-50-F3, U-48-F3)', async (role) => {
  const { page } = await renderStaffHome({
    page: () => Response.json({ username: 'synthetic.staff', roles: [role], superAdmin: false }),
  });
  const links = [...page.querySelectorAll('nav[aria-label="Staff pages"] a')];
  expect(links[2].textContent).toBe('Guest orders');
  expect(links[3].getAttribute('href')).toBe('/staff/reports');
  expect(links[3].textContent).toBe('Reports');
  expect(links.filter((link) => link.getAttribute('href') === '/staff/reports')).toHaveLength(1);
});
it.each(['ADMIN', 'MODERATOR'])('links Store settings only for an Admin (Ticket 32 D13): %s', async (role) => {
  const { page } = await renderStaffHome({
    page: () => Response.json({ username: 'synthetic.staff', roles: [role], superAdmin: false }),
  });
  const link = page.querySelector('nav[aria-label="Staff pages"] a[href="/admin/settings"]');
  expect(link?.textContent ?? null).toBe(role === 'ADMIN' ? 'Store settings' : null);
});
