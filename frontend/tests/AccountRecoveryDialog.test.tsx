// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountRecoveryCard } from '../src/admin/AccountRecoveryCard';
import { useSession } from '../src/auth/SessionProvider';
import { createSessionClient } from '../src/lib/session';
import { adminUser, apiRoutes, deferred, installFakeLocks, sessionBody } from './fakeApi';
import { renderWithSession, requiredElement, setInputValue, settle, unmountAll } from './renderWithSession';

installFakeLocks();
const id = '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => '/admin/users' }));
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(unmountAll);

const path = `/api/admin/users/${id}/account-recovery`;
const overview = { eligibility: 'ELIGIBLE', pendingCodeExpiresAt: null, checks: [] };
const code = '7KQ2-M9XD-4HTR';
const issued = { checkId: '0b6e2a9e-1b7d-4c3e-9a51-0d2b8f4e7a10', recordedAt: '2026-12-05T09:50:00Z', method: 'VIDEO_CALL',
  outcome: 'VERIFIED', username: 'recover_demo', recoveryCode: code, codeExpiresAt: '2026-12-05T10:20:00Z', replayed: false };
const notVerified = { ...issued, outcome: 'NOT_VERIFIED', recoveryCode: null, codeExpiresAt: null };
const replayed = { ...issued, recoveryCode: null, codeExpiresAt: null, replayed: true };

type Answer = () => Response | Promise<Response>;
/** The overview GET always answers; each check POST takes the next answer. */
function checkApi(...answers: Answer[]) {
  const bodies: Record<string, unknown>[] = [];
  const api = apiRoutes({
    '/api/auth/refresh': () => Response.json(sessionBody('verified', adminUser)),
    [path]: async (request) => {
      if (request.method !== 'POST') return Response.json(overview);
      bodies.push(await request.json() as Record<string, unknown>);
      return (answers.shift() ?? (() => Response.json(issued)))();
    },
  });
  return { ...api, bodies, reads: () => api.requests.filter((request) => request.method === 'GET'
    && new URL(request.url).pathname === path).length };
}
async function renderCard(api: ReturnType<typeof checkApi>) {
  const page = await renderWithSession(createElement(AccountRecoveryCard, { userId: id }), createSessionClient({ fetch: api.fetch }));
  await settle();
  return page;
}
function button(page: ParentNode, text: string) {
  return [...page.querySelectorAll('button')].find((item) => item.textContent === text);
}
async function click(page: ParentNode, text: string) {
  const target = button(page, text);
  if (!target) throw new Error(`No ${text} button`);
  await act(async () => target.click());
  await settle();
}
async function open(page: HTMLElement) {
  await click(page, 'Start recovery check');
  return requiredElement<HTMLDialogElement>(page, 'dialog');
}
async function fill(dialog: HTMLElement, choices = ['VIDEO_CALL', 'VERIFIED'], password = 'admin-secret') {
  for (const value of choices) await act(async () => requiredElement<HTMLInputElement>(dialog, `input[value="${value}"]`).click());
  setInputValue(dialog, '#account-recovery-password', password);
}
async function save(dialog: HTMLElement) {
  await act(async () => requiredElement(dialog, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await settle();
}
async function escape(dialog: HTMLElement) {
  await act(async () => dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
  await settle();
}
/** A browser may close a modal on Escape without a `cancel` event; only `close` then fires. */
async function forcedClose(dialog: HTMLDialogElement) {
  await act(async () => { dialog.close(); dialog.dispatchEvent(new Event('close')); });
  await settle();
}
const passwordField = (dialog: HTMLElement) => requiredElement<HTMLInputElement>(dialog, '#account-recovery-password');
const saveButton = (dialog: HTMLElement) => requiredElement<HTMLButtonElement>(dialog, 'button[type="submit"]');
const failure = (code: string, status: number): Answer => () => Response.json({ code, message: 'private-server-text' }, { status });
/** Presses Tab (or Shift+Tab) on the focused element; returns whether the dialog took over the move. */
async function tab(shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  await act(async () => { (document.activeElement as HTMLElement).dispatchEvent(event); });
  return event.defaultPrevented;
}

describe('AccountRecoveryDialog form', () => {
  it('opens a labelled modal with guidance, two unselected radio groups and an empty password', async () => {
    const page = await renderCard(checkApi());
    const dialog = await open(page);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(requiredElement(page, `#${dialog.getAttribute('aria-labelledby')}`).textContent).toBe('Recovery check');
    expect(dialog.textContent).toContain('Check government photo ID against the profile name and date of birth.');
    expect([...dialog.querySelectorAll('legend')].map((legend) => legend.textContent)).toEqual(['How did you check?', 'Result']);
    expect([...dialog.querySelectorAll('label')].map((label) => label.textContent))
      .toEqual(['Video call', 'In person', 'Identity confirmed', 'Couldn’t confirm', 'Your password']);
    expect([...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')].some((radio) => radio.checked)).toBe(false);
    expect(passwordField(dialog).type).toBe('password');
    expect(passwordField(dialog).autocomplete).toBe('current-password');
    expect(passwordField(dialog).value).toBe('');
  });

  it('enables Save check only after both choices and the password are set', async () => {
    const api = checkApi();
    const page = await renderCard(api);
    const dialog = await open(page);
    expect(saveButton(dialog).disabled).toBe(true);
    await fill(dialog, ['IN_PERSON'], 'admin-secret');
    expect(saveButton(dialog).disabled).toBe(true);
    await save(dialog);
    expect(api.bodies).toEqual([]);
    await fill(dialog, ['VERIFIED'], '');
    expect(saveButton(dialog).disabled).toBe(true);
    setInputValue(dialog, '#account-recovery-password', 'admin-secret');
    expect(saveButton(dialog).disabled).toBe(false);
  });

  it('keeps Save check disabled and sends nothing for a whitespace-only password', async () => {
    const api = checkApi();
    const page = await renderCard(api);
    const dialog = await open(page);
    await fill(dialog, ['VIDEO_CALL', 'VERIFIED'], '   ');
    expect(saveButton(dialog).disabled).toBe(true);
    await save(dialog);
    expect(api.bodies).toEqual([]);
  });

  it('sends one commandId per opening, reuses it on a retry and makes a new one on reopening', async () => {
    const api = checkApi(failure('CURRENT_PASSWORD_INVALID', 400), () => Response.json(issued), () => Response.json(issued));
    const page = await renderCard(api);
    let dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    setInputValue(dialog, '#account-recovery-password', 'admin-secret');
    await save(dialog);
    await click(dialog, 'Done');
    dialog = await open(page);
    await fill(dialog, ['IN_PERSON', 'VERIFIED'], 'another-secret');
    await save(dialog);
    const [first, retry, reopened] = api.bodies;
    expect(first).toEqual({ commandId: expect.stringMatching(/^[0-9a-f-]{36}$/), method: 'VIDEO_CALL', outcome: 'VERIFIED',
      password: 'admin-secret' });
    expect(retry.commandId).toBe(first.commandId);
    expect(reopened).toMatchObject({ method: 'IN_PERSON', outcome: 'VERIFIED', password: 'another-secret' });
    expect(reopened.commandId).not.toBe(first.commandId);
  });

  it('shows a wrong password as a field error linked to the password and clears it', async () => {
    const page = await renderCard(checkApi(failure('CURRENT_PASSWORD_INVALID', 400)));
    const dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    const field = passwordField(dialog);
    const message = requiredElement(dialog, '#account-recovery-password-error');
    expect(message.textContent).toBe('Your password is wrong.');
    expect(message.getAttribute('role')).toBe('alert');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe('account-recovery-password-error');
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    expect(dialog.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(dialog.textContent).not.toContain('private-server-text');
    setInputValue(dialog, '#account-recovery-password', 'x');
    expect(dialog.querySelector('#account-recovery-password-error')).toBeNull();
    expect(field.hasAttribute('aria-invalid')).toBe(false);
  });

  it.each([
    [failure('TOO_MANY_ATTEMPTS', 429), 'Too many wrong passwords. Try again later.'],
    [failure('RECOVERY_REFUSED', 409), 'This account can’t be recovered here.'],
    [failure('ID_CONFLICT', 409), 'This check changed. Close it and start again.'],
    [failure('ACCESS_DENIED', 403), 'You no longer have access to this.'],
    [failure('INTERNAL_ERROR', 500), 'We couldn’t save the check. Try again.'],
    [() => Response.json({ ...issued, recoveryCode: 'bad' }), 'We couldn’t save the check. Try again.'],
    [() => { throw new Error('network'); }, 'We couldn’t save the check. Try again.'],
  ] as [Answer, string][])('shows a dialog-level alert linked to no field (%#)', async (answer, text) => {
    const page = await renderCard(checkApi(answer));
    const dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    const alerts = [...dialog.querySelectorAll('[role="alert"]')];
    expect(alerts.map((alert) => alert.textContent)).toEqual([text]);
    expect(passwordField(dialog).hasAttribute('aria-describedby')).toBe(false);
    expect(passwordField(dialog).hasAttribute('aria-invalid')).toBe(false);
    expect(passwordField(dialog).value).toBe('');
    expect(dialog.querySelector('input[value="VIDEO_CALL"]')).toHaveProperty('checked', true);
    expect(dialog.textContent).not.toContain('private-server-text');
  });

  it('wraps Tab between the real first and last tab stops when a radio is checked', async () => {
    const page = await renderCard(checkApi());
    const dialog = await open(page);
    await fill(dialog, ['IN_PERSON', 'VERIFIED']);
    const inPerson = requiredElement<HTMLInputElement>(dialog, 'input[value="IN_PERSON"]');
    inPerson.focus();
    await tab(true);
    expect(document.activeElement).toBe(saveButton(dialog));
    await tab(false);
    expect(document.activeElement).toBe(inPerson);
  });

  it('wraps Shift+Tab from any radio of an unchecked first group, where the browser enters it backwards', async () => {
    const page = await renderCard(checkApi());
    const dialog = await open(page);
    const inPerson = requiredElement<HTMLInputElement>(dialog, 'input[value="IN_PERSON"]');
    inPerson.focus();
    expect(await tab(true)).toBe(true);
    expect(document.activeElement).toBe(button(dialog, 'Cancel'));
    expect(await tab(false)).toBe(true);
    expect(document.activeElement).toBe(requiredElement(dialog, 'input[value="VIDEO_CALL"]'));
    inPerson.focus();
    expect(await tab(false)).toBe(false);
  });

  it('closes on Cancel or Escape without a reload and returns focus to the Start button', async () => {
    const api = checkApi();
    const page = await renderCard(api);
    for (const close of ['Cancel', 'Escape']) {
      const dialog = await open(page);
      await fill(dialog);
      if (close === 'Cancel') await click(dialog, 'Cancel'); else await escape(dialog);
      expect(page.querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(button(page, 'Start recovery check'));
    }
    expect(api.bodies).toEqual([]);
    expect(api.reads()).toBe(1);
    expect(page.innerHTML).not.toContain('admin-secret');
  });

  it('keeps the dialog open while saving: Cancel is disabled, Escape and repeated submits are ignored', async () => {
    const held = deferred<Response>();
    const api = checkApi(() => held.promise);
    const page = await renderCard(api);
    const dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    expect(saveButton(dialog).disabled).toBe(true);
    expect(saveButton(dialog).textContent).toBe('Saving…');
    expect(button(dialog, 'Cancel')?.disabled).toBe(true);
    await escape(dialog);
    await save(dialog);
    expect(page.querySelector('dialog')).toBe(dialog);
    expect(api.bodies).toHaveLength(1);
    await act(async () => held.resolve(Response.json(issued)));
    await settle();
    expect(dialog.textContent).toContain(code);
  });

  it('reopens a dialog the browser closes while saving, so the issued code still shows', async () => {
    const held = deferred<Response>();
    const page = await renderCard(checkApi(() => held.promise));
    const dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    await forcedClose(dialog);
    expect(page.querySelector('dialog')).toBe(dialog);
    expect(dialog.hasAttribute('open')).toBe(true);
    await act(async () => held.resolve(Response.json(issued)));
    await settle();
    expect(dialog.textContent).toContain(code);
  });

  it('closes the form view on a browser close without a reload', async () => {
    const api = checkApi();
    const page = await renderCard(api);
    await forcedClose(await open(page));
    expect(page.querySelector('dialog')).toBeNull();
    expect(api.reads()).toBe(1);
    expect(document.activeElement).toBe(button(page, 'Start recovery check'));
  });

  it.each([
    ['a lost answer', (() => { throw new Error('network'); }) as Answer, 2],
    ['a server error', failure('INTERNAL_ERROR', 500), 2],
    ['an invalid answer', (() => Response.json({ ...issued, recoveryCode: 'bad' })) as Answer, 2],
    ['a definite refusal', failure('TOO_MANY_ATTEMPTS', 429), 1],
  ])('after %s, Cancel reloads the card only if the check may have been saved', async (_, answer, reads) => {
    const api = checkApi(answer);
    const page = await renderCard(api);
    const dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    await click(dialog, 'Cancel');
    expect(page.querySelector('dialog')).toBeNull();
    expect(api.reads()).toBe(reads);
  });
});

describe('AccountRecoveryDialog results', () => {
  it('shows the username and code once, then Done removes them and reloads the card', async () => {
    const api = checkApi();
    const page = await renderCard(api);
    const dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    expect(dialog.textContent).toContain('Read this to the customer');
    expect(dialog.textContent).toContain('recover_demo');
    expect(requiredElement(dialog, '.secret-value').textContent).toBe(code);
    expect(dialog.textContent).toContain('It works once and expires at 5 Dec 2026, 4:20 pm. It won’t be shown again.');
    expect(dialog.querySelector('form')).toBeNull();
    expect(dialog.querySelector('[role="status"], [aria-live]')).toBeNull();
    // Focus lands on the heading, not on Done, so a stray Enter does not discard the code unseen.
    const heading = requiredElement(dialog, 'h3');
    expect(heading.textContent).toBe('Read this to the customer');
    expect(document.activeElement).toBe(heading);
    // Tab from the heading reaches Done; Shift+Tab from it and Tab from Done stay in the dialog, on Done.
    expect(await tab(false)).toBe(false);
    expect(await tab(true)).toBe(true);
    expect(document.activeElement).toBe(button(dialog, 'Done'));
    expect(await tab(false)).toBe(true);
    expect(document.activeElement).toBe(button(dialog, 'Done'));
    await click(dialog, 'Done');
    expect(page.querySelector('dialog')).toBeNull();
    expect(page.innerHTML).not.toContain(code);
    expect(page.innerHTML).not.toContain('admin-secret');
    expect(api.reads()).toBe(2);
    expect(document.activeElement).toBe(button(page, 'Start recovery check'));
  });

  it('treats Escape on the issued view exactly as Done', async () => {
    const api = checkApi();
    const page = await renderCard(api);
    const dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    expect(dialog.textContent).toContain(code);
    await escape(dialog);
    expect(page.querySelector('dialog')).toBeNull();
    expect(page.innerHTML).not.toContain(code);
    expect(api.reads()).toBe(2);
    expect(document.activeElement).toBe(button(page, 'Start recovery check'));
    const reopened = await open(page);
    expect(reopened.textContent).not.toContain(code);
    expect(reopened.querySelector('form')).not.toBeNull();
  });

  it.each([
    ['not verified', notVerified, 'Check saved. No code was issued.'],
    ['replayed', replayed, 'This check was already saved. Its code can’t be shown again. Start a new check if the customer still needs one.'],
  ])('shows the %s result without a code and closes it with Done or Escape, reloading the card', async (_, body, text) => {
    const api = checkApi(() => Response.json(body), () => Response.json(body));
    const page = await renderCard(api);
    for (const close of ['Done', 'Escape']) {
      const dialog = await open(page);
      await fill(dialog, ['VIDEO_CALL', body.outcome]);
      await save(dialog);
      expect(dialog.textContent).toContain(text);
      expect(dialog.querySelector('.secret-value')).toBeNull();
      expect(dialog.textContent).not.toMatch(/[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/);
      const done = button(dialog, 'Done')!;
      expect(document.activeElement).toBe(done);
      // Focus lands on Done, so the result text is its description and is read with it.
      expect(requiredElement(dialog, `#${done.getAttribute('aria-describedby')}`).textContent).toBe(text);
      if (close === 'Done') await click(dialog, 'Done'); else await escape(dialog);
      expect(page.querySelector('dialog')).toBeNull();
    }
    expect(api.reads()).toBe(3);
  });

  it('shows a replayed Couldn’t confirm check as saved without a code, not as a code that can’t be shown', async () => {
    const page = await renderCard(checkApi(() => Response.json({ ...notVerified, replayed: true })));
    const dialog = await open(page);
    await fill(dialog, ['VIDEO_CALL', 'NOT_VERIFIED']);
    await save(dialog);
    expect(dialog.textContent).toContain('Check saved. No code was issued.');
    expect(dialog.textContent).not.toContain('Its code can’t be shown again.');
  });

  it('closes the issued view on a browser close exactly as Done', async () => {
    const api = checkApi();
    const page = await renderCard(api);
    const dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    expect(dialog.textContent).toContain(code);
    await forcedClose(dialog);
    expect(page.querySelector('dialog')).toBeNull();
    expect(page.innerHTML).not.toContain(code);
    expect(api.reads()).toBe(2);
  });

  it('removes the card and an issued code as soon as sign-out starts', async () => {
    const logout = deferred<Response>();
    const api = apiRoutes({
      '/api/auth/refresh': () => Response.json(sessionBody('verified', adminUser)),
      '/api/auth/logout': () => logout.promise,
      [path]: (request) => request.method === 'POST' ? Response.json(issued) : Response.json(overview),
    });
    function SignOut() { const session = useSession(); return createElement('button', { onClick: () => void session.signOut() }, 'Test sign out'); }
    const page = await renderWithSession(createElement(Fragment, null, createElement(SignOut), createElement(AccountRecoveryCard, { userId: id })),
      createSessionClient({ fetch: api.fetch }));
    await settle();
    const dialog = await open(page);
    await fill(dialog);
    await save(dialog);
    expect(dialog.textContent).toContain(code);
    await click(page, 'Test sign out');
    expect(page.querySelector('dialog')).toBeNull();
    expect(page.querySelector('#account-recovery-heading')).toBeNull();
    expect(page.innerHTML).not.toContain(code);
    await act(async () => logout.resolve(new Response(null, { status: 204 })));
    await settle();
  });
});
