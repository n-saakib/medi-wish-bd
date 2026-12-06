// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountRecoveryForm } from '../src/auth/AccountRecoveryForm';
import { createSessionClient } from '../src/lib/session';
import { apiRoutes, deferred, installFakeLocks, sessionBody } from './fakeApi';
import { renderWithSession, requiredElement, setInputValue, settle, submitForm, unmountAll } from './renderWithSession';

installFakeLocks();
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/recover-access' }));
beforeEach(() => router.replace.mockClear());
afterEach(async () => { await unmountAll(); vi.unstubAllGlobals(); });

const completion = '/api/auth/account-recovery/complete';
const code = '7KQ2-M9XD-4HTR';
type Answer = () => Response | Promise<Response>;

/** A signed-out visitor; each completion POST takes the next answer (204 once they run out). */
function recoveryApi(...answers: Answer[]) {
  const bodies: Record<string, unknown>[] = [];
  const api = apiRoutes({
    '/api/auth/refresh': () => new Response(null, { status: 204 }),
    [completion]: async (request) => {
      bodies.push(await request.json() as Record<string, unknown>);
      return (answers.shift() ?? (() => new Response(null, { status: 204 })))();
    },
  });
  return { ...api, bodies };
}
/** The public completion uses the global `fetch`, like registration; the session restore uses the client's. */
async function renderForm(api: { fetch: ReturnType<typeof apiRoutes>['fetch'] }) {
  vi.stubGlobal('fetch', api.fetch);
  const page = await renderWithSession(createElement(AccountRecoveryForm), createSessionClient({ fetch: api.fetch }));
  await settle();
  return page;
}
async function fillAndSubmit(page: HTMLElement, values: { username?: string; code?: string; password?: string } = {}) {
  setInputValue(page, '#recover-access-username', values.username ?? 'Recover_Demo ');
  setInputValue(page, '#recover-access-code', values.code ?? code);
  setInputValue(page, '#recover-access-password', values.password ?? 'new-secret');
  await submitForm(page);
  await settle();
}
const field = (page: HTMLElement, name: string) => requiredElement<HTMLInputElement>(page, `#recover-access-${name}`);
function fieldError(page: HTMLElement, name: string): string | null {
  const input = field(page, name);
  if (input.getAttribute('aria-invalid') !== 'true') return null;
  const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
  return ids.map((id) => page.querySelector(`[id="${id}"]`)?.textContent).find((text) => text) ?? null;
}

describe('AccountRecoveryForm', () => {
  it('renders the labelled, natively posting form with the design copy', async () => {
    const page = await renderForm(recoveryApi());
    expect(requiredElement(page, 'h1').textContent).toBe('Recover your account');
    expect(page.textContent).toContain('Contact Medi Wish support. After checking your identity, they’ll give you a recovery code.');
    const form = requiredElement<HTMLFormElement>(page, 'form');
    expect(form.getAttribute('method')).toBe('post');
    expect(form.noValidate).toBe(true);
    expect(['username', 'code', 'password'].map((name) => requiredElement(page, `label[for="recover-access-${name}"]`).textContent))
      .toEqual(['Username', 'Recovery code', 'New password']);
    expect(field(page, 'code').placeholder).toBe('XXXX-XXXX-XXXX');
    const password = field(page, 'password');
    expect([password.type, password.autocomplete, password.required, password.minLength, password.hasAttribute('maxlength')])
      .toEqual(['password', 'new-password', true, 6, false]);
    expect(password.getAttribute('aria-describedby')).toBe('recover-access-password-hint');
    expect(requiredElement(page, '#recover-access-password-hint').textContent).toBe('6 to 30 characters.');
    expect(requiredElement(page, 'button[type="submit"]').textContent).toBe('Change password');
  });

  it('names every missing field and sends nothing', async () => {
    const api = recoveryApi();
    const page = await renderForm(api);
    await submitForm(page);
    for (const name of ['username', 'code', 'password']) expect(fieldError(page, name)).toBeTruthy();
    expect(fieldError(page, 'password')).not.toBe('6 to 30 characters.');
    expect(document.activeElement).toBe(field(page, 'username'));
    expect(api.bodies).toEqual([]);
  });

  it.each([['7KQ2-M9XD-4HT'], ['UKQ2-M9XD-4HTR'], ['7KQ2-M9XD-4HTR-0']])('refuses the malformed code %j', async (value) => {
    const api = recoveryApi();
    const page = await renderForm(api);
    await fillAndSubmit(page, { code: value });
    expect(fieldError(page, 'code')).toBeTruthy();
    expect(fieldError(page, 'username')).toBeNull();
    expect(document.activeElement).toBe(field(page, 'code'));
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(api.bodies).toEqual([]);
  });

  it.each(['short', '      '])('refuses the new password %j', async (password) => {
    const api = recoveryApi();
    const page = await renderForm(api);
    await fillAndSubmit(page, { password });
    expect(fieldError(page, 'password')).toBeTruthy();
    expect(page.querySelector('#recover-access-password-hint')).toBeNull();
    expect(api.bodies).toEqual([]);
  });

  it('sends the trimmed username and the normalized code, and is busy while sending', async () => {
    const held = deferred<Response>();
    const api = recoveryApi(() => held.promise);
    const page = await renderForm(api);
    await fillAndSubmit(page, { code: '7kq2 m9xd 4htr' });
    const submit = requiredElement<HTMLButtonElement>(page, 'button[type="submit"]');
    expect(submit.disabled).toBe(true);
    expect(submit.textContent).toBe('Changing…');
    await submitForm(page);
    expect(api.bodies).toEqual([{ username: 'Recover_Demo', recoveryCode: '7KQ2M9XD4HTR', newPassword: 'new-secret' }]);
    await act(async () => held.resolve(new Response(null, { status: 204 })));
    await settle();
  });

  it('clears a new password longer than 30 characters with an alert and sends nothing', async () => {
    const api = recoveryApi();
    const page = await renderForm(api);
    setInputValue(page, '#recover-access-password', 'x'.repeat(30));
    expect(field(page, 'password').value).toBe('x'.repeat(30));
    expect(fieldError(page, 'password')).toBeNull();
    setInputValue(page, '#recover-access-password', 'x'.repeat(31));
    expect(field(page, 'password').value).toBe('');
    expect(fieldError(page, 'password')).toBe('That password is longer than 30 characters, so it was cleared. Enter 6 to 30 characters.');
    // An alert, because focus stays in the password field and nothing else announces the change.
    expect(requiredElement(page, '#recover-access-password-error').getAttribute('role')).toBe('alert');
    expect(page.querySelector('#recover-access-password-hint')).toBeNull();
    await submitForm(page);
    expect(fieldError(page, 'password')).toBe('Enter a new password of 6 to 30 characters.');
    expect(page.querySelector('[role="alert"]')).toBeNull();
    setInputValue(page, '#recover-access-password', 'new-secret');
    expect(field(page, 'password').value).toBe('new-secret');
    expect(fieldError(page, 'password')).toBeNull();
    expect(api.bodies).toEqual([]);
  });

  it('shows a wrong code under the code field, clears code and password and focuses the code', async () => {
    const page = await renderForm(recoveryApi(() => Response.json({ code: 'RECOVERY_CODE_INVALID', message: 'private' }, { status: 400 })));
    await fillAndSubmit(page);
    expect(fieldError(page, 'code')).toBe('That code is wrong or has expired. Ask support for a new code.');
    // An alert, so it is heard even when focus is already in the code field (Enter pressed there).
    expect(requiredElement(page, '#recover-access-code-error').getAttribute('role')).toBe('alert');
    expect(field(page, 'code').value).toBe('');
    expect(field(page, 'password').value).toBe('');
    expect(field(page, 'username').value).toBe('Recover_Demo ');
    expect(document.activeElement).toBe(field(page, 'code'));
    expect(page.textContent).not.toContain('private');
    setInputValue(page, '#recover-access-code', code);
    expect(fieldError(page, 'code')).toBeNull();
  });

  it.each([
    ['a network failure', () => { throw new Error('network'); }, 'The request could not be completed.'],
    ['INVALID_REQUEST', () => Response.json({ code: 'INVALID_REQUEST' }, { status: 400 }), 'Check your details and try again.'],
  ] as [string, Answer, string][])('keeps username and code after %s and clears only the password', async (_, answer, text) => {
    const page = await renderForm(recoveryApi(answer));
    await fillAndSubmit(page);
    expect(requiredElement(page, '[role="alert"]').textContent).toBe(text);
    expect(field(page, 'username').value).toBe('Recover_Demo ');
    expect(field(page, 'code').value).toBe(code);
    expect(field(page, 'password').value).toBe('');
    expect(fieldError(page, 'code')).toBeNull();
  });

  it('replaces the form with the success text and a single Sign in link, leaving no typed value', async () => {
    const api = recoveryApi();
    const page = await renderForm(api);
    await fillAndSubmit(page, { username: 'recover_demo', password: 'brand-new-secret' });
    expect(page.textContent).toContain('Your password is changed.');
    expect(page.textContent).toContain('Sign in with your new password. You’re signed out on every device.');
    expect(page.querySelector('form')).toBeNull();
    expect(page.querySelector('input')).toBeNull();
    expect([...page.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href')]))
      .toEqual([['Sign in', '/sign-in']]);
    for (const value of ['recover_demo', code, code.replace(/-/g, ''), 'brand-new-secret']) expect(page.innerHTML).not.toContain(value);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('sends a signed-in visitor to their account', async () => {
    const api = apiRoutes({ '/api/auth/refresh': () => Response.json(sessionBody()) });
    await renderForm(api);
    expect(router.replace).toHaveBeenCalledWith('/account');
  });
});
