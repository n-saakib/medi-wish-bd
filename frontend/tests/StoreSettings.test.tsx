// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreSettings } from '../src/admin/StoreSettings';
import { createSessionClient } from '../src/lib/session';
import { adminUser, apiErrorResponse, apiRoutes, deferred, installFakeLocks, sessionBody } from './fakeApi';
import { renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

installFakeLocks();
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/settings' }));
beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

const settingPath = '/api/admin/settings/guest-password-email';
type Answer = (request: Request) => Response | Promise<Response>;

async function mount(read: Answer, write: Answer = async (request) => Response.json(await request.json())) {
  const api = apiRoutes({
    '/api/auth/refresh': () => Response.json(sessionBody('verified', adminUser)),
    [settingPath]: (request) => (request.method === 'PUT' ? write(request) : read(request)),
  });
  const page = await renderWithSession(createElement(StoreSettings), createSessionClient({ fetch: api.fetch }));
  await settle();
  return { page, api, writes: () => api.requests.filter((request) => request.method === 'PUT') };
}
const checkbox = (page: HTMLElement) => requiredElement<HTMLInputElement>(page, 'input[type="checkbox"]');
const save = (page: HTMLElement) => [...page.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Save')!;
const click = async (target: HTMLElement) => {
  await act(async () => { target.click(); });
  await settle();
};

describe('StoreSettings (Ticket 32 D13)', () => {
  it('shows one card with the labelled checkbox, its help and Save disabled until changed', async () => {
    const { page } = await mount(() => Response.json({ enabled: false }));
    expect(requiredElement(page, 'h1').textContent).toBe('Store settings');
    expect(page.querySelectorAll('section.card')).toHaveLength(1);
    expect(requiredElement(page, 'section.card h2').textContent).toBe('Guest order password email');
    const box = checkbox(page);
    expect(box.checked).toBe(false);
    expect(requiredElement(page, `label[for="${box.id}"]`).textContent)
      .toBe('Offer “Email it to yourself” on the order confirmation page');
    expect(requiredElement(page, `#${box.getAttribute('aria-describedby')}`).textContent).toContain('Passwords are never sent by SMS.');
    expect(save(page).disabled).toBe(true);
    expect(page.querySelector('.alert')).toBeNull();
    await click(box);
    expect(save(page).disabled).toBe(false);
    await click(box);
    expect(save(page).disabled).toBe(true);
  });

  it('saves the change, announces it and disables Save again', async () => {
    const held = deferred<Response>();
    const { page, writes } = await mount(() => Response.json({ enabled: false }), () => held.promise);
    await click(checkbox(page));
    await click(save(page));
    expect([save(page).disabled, save(page).getAttribute('aria-busy')]).toEqual([true, 'true']);
    expect(writes()).toHaveLength(1);
    expect(await writes()[0].clone().text()).toBe('{"enabled":true}');
    await act(async () => held.resolve(Response.json({ enabled: true })));
    await settle();
    expect(requiredElement(page, '[role="status"].alert').textContent).toBe('Setting saved.');
    expect(checkbox(page).checked).toBe(true);
    expect(save(page).disabled).toBe(true);
    await click(checkbox(page));
    expect(page.querySelector('.alert')).toBeNull();
  });

  it('keeps the change and shows a refused save', async () => {
    const { page } = await mount(() => Response.json({ enabled: true }), () => apiErrorResponse(403, 'ACCESS_DENIED'));
    await click(checkbox(page));
    await click(save(page));
    expect(requiredElement(page, '[role="alert"]').textContent).toBe('You don’t have permission to do that.');
    expect(checkbox(page).checked).toBe(false);
    expect(save(page).disabled).toBe(false);
  });

  it('shows only the Admin-only notice when the read is refused', async () => {
    const { page } = await mount(() => Response.json({ code: 'ACCESS_DENIED', message: 'private-server-text' }, { status: 403 }));
    const alert = requiredElement(page, '[role="alert"]');
    expect(alert.textContent).toBe('Only Admins can change store settings.');
    expect(document.activeElement).toBe(alert);
    expect(page.querySelector('input')).toBeNull();
    expect(page.querySelector('section.card')).toBeNull();
    expect(page.textContent).not.toContain('private-server-text');
  });

  it('shows loading, then a load failure with Try again, which reads again', async () => {
    let fail = true;
    const answer = deferred<Response>();
    let first = true;
    const { page } = await mount(() => {
      if (first) {
        first = false;
        return answer.promise;
      }
      return fail ? apiErrorResponse(503, 'UNAVAILABLE') : Response.json({ enabled: false });
    });
    expect(requiredElement(page, 'p[role="status"]').textContent).toBe('Loading settings…');
    await act(async () => answer.resolve(apiErrorResponse(500, 'INTERNAL_ERROR')));
    await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toBe("We couldn't load the settings. Try again.");
    fail = false;
    await click([...page.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Try again')!);
    expect(checkbox(page).checked).toBe(false);
  });
});
