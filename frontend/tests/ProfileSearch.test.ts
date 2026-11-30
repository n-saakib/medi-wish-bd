// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileSearch } from '../src/admin/ProfileSearch';
import { createSessionClient } from '../src/lib/session';
import { useSession } from '../src/auth/SessionProvider';
import { apiRoutes, deferred, installFakeLocks, adminUser, sessionBody } from './fakeApi';
import { renderWithSession, requiredElement, settle, setInputValue, submitForm, unmountAll } from './renderWithSession';

installFakeLocks();
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/users' }));
afterEach(unmountAll);
const user = { id: '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f', username: 'demo.customer', fullName: 'Demo Customer',
  role: 'CUSTOMER', accountState: 'ACTIVE', createdAt: '2026-09-27T08:15:00Z' };
const firstPage = { items: [user], page: 0, size: 20, totalItems: 1 };
function profileApi(search: Parameters<typeof apiRoutes>[0][string]) {
  return apiRoutes({ '/api/auth/refresh': () => Response.json(sessionBody('verified', adminUser)),
    '/api/admin/users/profile-search': search });
}
function searches(api: ReturnType<typeof profileApi>) {
  return api.requests.filter((request) => new URL(request.url).pathname === '/api/admin/users/profile-search');
}
const deny = () => undefined;
describe('ProfileSearch', () => {
  it('waits for submission, then renders the bounded profile summary and UUID link', async () => {
    const api = profileApi(() => Response.json(firstPage));
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied: deny }), createSessionClient({ fetch: api.fetch }));
    await settle();
    expect(searches(api)).toHaveLength(0);
    expect(page.querySelector('table')).toBeNull();
    expect(page.querySelector('[role="status"]')).toBeNull();
    setInputValue(page, '#admin-profile-search', 'demo.customer');
    await submitForm(page);
    await settle();
    expect(await searches(api)[0]?.clone().json()).toEqual({ username: 'demo.customer', page: 0, size: 20 });
    expect(requiredElement(page, 'table').getAttribute('aria-label')).toBe('Profile search results');
    expect([...page.querySelectorAll('th')].map((cell) => cell.textContent)).toEqual(['User', 'Role', 'Account', 'Joined', 'Open']);
    expect(requiredElement(page, 'tbody').textContent).toContain('Demo Customer');
    expect(requiredElement(page, 'tbody').textContent).toContain('Customer');
    expect(requiredElement(page, 'tbody').textContent).toContain('Active');
    expect(requiredElement(page, 'tbody a').getAttribute('href')).toBe(`/admin/users/${user.id}`);
  });
});

describe('ProfileSearch recovery', () => {
  it('retries a generic error exactly once and drops the alert when rows return', async () => {
    let fails = true;
    const api = profileApi(() => fails ? Response.json({ code: 'INTERNAL_ERROR', message: 'private-server-text' }, { status: 500 }) : Response.json(firstPage));
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied: deny }), createSessionClient({ fetch: api.fetch }));
    await submitForm(page); await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toContain('The request could not be completed.');
    expect(page.textContent).not.toContain('private-server-text');
    fails = false;
    const retry = [...page.querySelectorAll('button')].find((button) => button.textContent === 'Try again');
    expect(retry).toBeDefined();
    await act(async () => retry?.click()); await settle();
    expect(searches(api)).toHaveLength(2);
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(requiredElement(page, 'tbody').textContent).toContain(user.username);
  });
});

describe('ProfileSearch pager', () => {
  it('carries the submitted filter and keeps focus in the pager after Next becomes disabled', async () => {
    const next = deferred<Response>();
    const api = profileApi(async (request) => (await request.clone().json() as { page: number }).page ? next.promise : Response.json({ ...firstPage, totalItems: 21 }));
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied: deny }), createSessionClient({ fetch: api.fetch }));
    setInputValue(page, '#admin-profile-search', 'demo.customer');
    await submitForm(page); await settle();
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === label)!;
    expect(button('Next')).toBeDefined();
    button('Next').focus();
    setInputValue(page, '#admin-profile-search', 'changed');
    await act(async () => button('Next').click()); await settle();
    expect(requiredElement(page, 'tbody').textContent).toContain(user.username);
    expect(await searches(api).at(-1)?.clone().json()).toEqual({ username: 'demo.customer', page: 1, size: 20 });
    await act(async () => next.resolve(Response.json({ ...firstPage, page: 1, totalItems: 21 }))); await settle();
    expect(button('Next').disabled).toBe(true);
    expect(document.activeElement).toBe(button('Previous'));
    expect(page.querySelector('[aria-live="polite"]')?.textContent).toBe('Showing 21–21 of 21');
    await submitForm(page); await settle();
    expect(await searches(api).at(-1)?.clone().json()).toEqual({ username: 'changed', page: 0, size: 20 });
  });
});

describe('ProfileSearch input and response states', () => {
  it.each([
    ['', { page: 0, size: 20 }], ['   ', { page: 0, size: 20 }],
    ['01700000001', { mobile: '01700000001', page: 0, size: 20 }],
    [' Demo@Example.test ', { email: 'Demo@Example.test', page: 0, size: 20 }],
  ])('submits the classified search only in its body (%j)', async (value, expected) => {
    const api = profileApi(() => Response.json({ ...firstPage, items: [], totalItems: 0 }));
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied: deny }), createSessionClient({ fetch: api.fetch }));
    setInputValue(page, '#admin-profile-search', value);
    await submitForm(page); await settle();
    expect(await searches(api)[0]?.clone().json()).toEqual(expected);
    expect(searches(api)[0]?.url).toBe('http://127.0.0.1:8080/api/admin/users/profile-search');
    expect(page.textContent).toContain('No users match.');
    expect(page.querySelector('table')).toBeNull();
  });
  it.each(['\t', 'a'.repeat(51)])('handles a local no-match without issuing a request', async (value) => {
    const api = profileApi(() => Response.json(firstPage));
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied: deny }), createSessionClient({ fetch: api.fetch }));
    setInputValue(page, '#admin-profile-search', value);
    await submitForm(page); await settle();
    expect(searches(api)).toHaveLength(0);
    expect(page.textContent).toContain('No users match.');
  });
  it('ignores a pending response after the next search becomes a local no-match', async () => {
    const held = deferred<Response>();
    const api = profileApi(() => held.promise);
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied: deny }), createSessionClient({ fetch: api.fetch }));
    await submitForm(page); await settle();
    setInputValue(page, '#admin-profile-search', 'a'.repeat(51));
    await submitForm(page); await settle();
    await act(async () => held.resolve(Response.json(firstPage))); await settle();
    expect(searches(api)).toHaveLength(1);
    expect(page.textContent).toContain('No users match.');
    expect(page.querySelector('table')).toBeNull();
  });
  it('hides the old rows while the next search loads, then shows only the newest result', async () => {
    const held = deferred<Response>(); let reads = 0;
    const api = profileApi(() => ++reads === 1 ? Response.json(firstPage) : held.promise);
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied: deny }), createSessionClient({ fetch: api.fetch }));
    await submitForm(page); await settle();
    await submitForm(page); await settle();
    expect(requiredElement(page, '[role="status"]').textContent).toBe('Loading users…');
    expect(page.textContent).not.toContain(user.username);
    await act(async () => held.resolve(Response.json({ ...firstPage, items: [{ ...user, fullName: null, accountState: 'CLOSURE_REQUESTED' }] }))); await settle();
    expect(requiredElement(page, 'tbody').textContent).toContain('No name');
    expect(requiredElement(page, 'tbody').textContent).toContain('Closure requested');
  });
  it('replaces prior rows with a bounded generic failure', async () => {
    let reads = 0;
    const api = profileApi(() => ++reads === 1 ? Response.json(firstPage) : Response.json({ code: 'INTERNAL_ERROR' }, { status: 500 }));
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied: deny }), createSessionClient({ fetch: api.fetch }));
    await submitForm(page); await settle();
    await submitForm(page); await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toContain('The request could not be completed.');
    expect(page.textContent).not.toContain(user.username);
  });
  it('ignores an older search response after the newer search finished', async () => {
    const held = deferred<Response>(); let reads = 0;
    const api = profileApi(() => ++reads === 1 ? held.promise : Response.json({ ...firstPage, items: [{ ...user, username: 'new.customer' }] }));
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied: deny }), createSessionClient({ fetch: api.fetch }));
    setInputValue(page, '#admin-profile-search', 'first'); await submitForm(page); await settle();
    setInputValue(page, '#admin-profile-search', 'second'); await submitForm(page); await settle();
    await act(async () => held.resolve(Response.json(firstPage))); await settle();
    expect(requiredElement(page, 'tbody').textContent).toContain('new.customer');
    expect(page.textContent).not.toContain(user.username);
  });
  it.each([['ACCESS_DENIED', true], ['INTERNAL_ERROR', false]] as const)('handles %s through the agreed denial boundary', async (code, denied) => {
    const onDenied = vi.fn();
    const api = profileApi(() => Response.json({ code }, { status: 403 }));
    const page = await renderWithSession(createElement(ProfileSearch, { onDenied }), createSessionClient({ fetch: api.fetch }));
    await submitForm(page); await settle();
    expect(onDenied).toHaveBeenCalledTimes(denied ? 1 : 0);
    if (!denied) expect(requiredElement(page, '[role="alert"]').textContent).toContain('The request could not be completed.');
  });
});

function SignOutControl() {
  const { signOut } = useSession();
  return createElement('button', { id: 'test-sign-out', onClick: () => void signOut() }, 'Sign out');
}

describe('ProfileSearch sign-out privacy', () => {
  it.each([false, true])('hides search state as sign-out starts and refuses late results (pending=%s)', async (pending) => {
    const logout = deferred<Response>();
    const search = deferred<Response>();
    const api = apiRoutes({
      '/api/auth/refresh': () => Response.json(sessionBody('verified', adminUser)),
      '/api/auth/logout': () => logout.promise,
      '/api/admin/users/profile-search': () => pending ? search.promise : Response.json(firstPage),
    });
    const page = await renderWithSession(createElement('div', null, createElement(SignOutControl),
      createElement(ProfileSearch, { onDenied: deny })), createSessionClient({ fetch: api.fetch }));
    setInputValue(page, '#admin-profile-search', user.username);
    await submitForm(page); await settle();
    if (!pending) expect(requiredElement(page, 'tbody').textContent).toContain(user.fullName);
    await act(async () => requiredElement<HTMLButtonElement>(page, '#test-sign-out').click()); await settle();
    try {
      expect(api.paths()).toContain('/api/auth/logout');
      expect(page.querySelector('form')).toBeNull();
      expect(page.querySelector('table')).toBeNull();
      expect(page.textContent).not.toContain(user.fullName);
      await act(async () => search.resolve(Response.json(firstPage))); await settle();
      expect(page.querySelector('form')).toBeNull();
      expect(page.querySelector('table')).toBeNull();
      expect(page.textContent).not.toContain(user.fullName);
    } finally {
      await act(async () => {
        search.resolve(Response.json(firstPage));
        logout.resolve(new Response(null, { status: 204 }));
      }); await settle();
    }
  });
});
