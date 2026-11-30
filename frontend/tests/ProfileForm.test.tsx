// @vitest-environment jsdom

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileForm } from '../src/account/ProfileForm';
import { useSession } from '../src/auth/SessionProvider';
import type { SessionClient } from '../src/lib/session';
import { deferred, restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, setInputValue, settle, signedInResponse, submitForm, unmountAll } from './renderWithSession';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/account/profile' }));

const profile = {
  username: 'sana', fullName: null, mobile: '01700000000', email: null, dateOfBirth: null, accountState: 'ACTIVE', version: 0,
};

beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

function source(answer: (path: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { path: string; init: RequestInit }[] = [];
  const authenticatedFetch: SessionClient['authenticatedFetch'] = async (path, init, read) => {
    calls.push({ path, init });
    return read(await answer(path, init));
  };
  return { calls, source: createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredCustomer), authenticatedFetch,
  }) };
}

function SessionControls() {
  const state = useSession();
  return <>
    <button id="test-sign-out" onClick={() => void state.signOut()}>Sign out</button>
    <button id="test-sign-in" onClick={() => void state.signIn('sana', 'synthetic-password')}>Sign in</button>
  </>;
}
describe('ProfileForm', () => {
  it('loads once, keeps a draft and its version, then reports a stale save', async () => {
    const { calls, source: session } = source((path, init) => {
      if (path.endsWith('/profile') && init.method === 'GET') return Response.json(profile);
      return Response.json({ code: 'STALE_UPDATE', message: 'server detail' }, { status: 409 });
    });
    const view = await renderWithSession(createElement(ProfileForm), session);
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').value).toBe('');
    expect(requiredElement<HTMLInputElement>(view, '#profile-mobile').value).toBe('01700000000');
    setInputValue(view, '#profile-full-name', 'Unsaved Draft');
    await submitForm(view);
    await settle();
    expect(calls.filter(({ init }) => init.method === 'GET')).toHaveLength(1);
    const save = calls.find(({ init }) => init.method === 'PUT');
    expect(JSON.parse(String(save?.init.body))).toEqual({ fullName: 'Unsaved Draft', email: null, mobile: '01700000000', dateOfBirth: null, version: 0 });
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').value).toBe('Unsaved Draft');
    expect(requiredElement(view, '[role="alert"]').textContent).toContain('This record changed after you opened it.');
  });

  it('holds one save request at a time and disables the editable fields', async () => {
    const held = deferred<Response>();
    const { calls, source: session } = source((_path, init) => init.method === 'PUT' ? held.promise : Response.json(profile));
    const view = await renderWithSession(createElement(ProfileForm), session);
    setInputValue(view, '#profile-full-name', 'First Save');
    await submitForm(view);
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').disabled).toBe(true);
    expect(requiredElement<HTMLInputElement>(view, '#profile-mobile').disabled).toBe(true);
    await submitForm(view);
    expect(calls.filter(({ init }) => init.method === 'PUT')).toHaveLength(1);
    await act(async () => held.resolve(Response.json({ ...profile, fullName: 'First Save', version: 1 })));
    await settle();
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').value).toBe('First Save');
    expect(view.querySelector('[role="status"]')?.textContent).toContain('Profile saved.');
  });

  it('makes every input read-only after the server reports account closure', async () => {
    const { source: session } = source((_path, init) => init.method === 'PUT'
      ? Response.json({ code: 'ACCOUNT_CLOSING', message: 'private detail' }, { status: 409 })
      : Response.json(profile));
    const view = await renderWithSession(createElement(ProfileForm), session);
    setInputValue(view, '#profile-full-name', 'Too Late');
    await submitForm(view);
    await settle();
    expect(view.textContent).toContain('Your account is closing.');
    expect(document.activeElement?.textContent).toBe('Your account is closing.');
    for (const input of view.querySelectorAll('input')) expect(input.disabled).toBe(true);
    expect(requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').disabled).toBe(true);
  });
  it('does not reveal a previous session profile or draft when the new session load fails', async () => {
    let reads = 0;
    const { source: base } = source(() => {
      reads += 1;
      return reads === 1 ? Response.json({ ...profile, fullName: 'Private Previous Name' })
        : Response.json({ code: 'INTERNAL_ERROR', message: 'private detail' }, { status: 500 });
    });
    const session = createSessionSource({ ...base,
      signIn: vi.fn().mockResolvedValue(signedInResponse), signOut: vi.fn().mockResolvedValue(undefined),
    });
    const view = await renderWithSession(<><ProfileForm /><SessionControls /></>, session);
    setInputValue(view, '#profile-full-name', 'Private Previous Draft');
    await act(async () => requiredElement<HTMLButtonElement>(view, '#test-sign-out').click());
    await settle();
    await act(async () => requiredElement<HTMLButtonElement>(view, '#test-sign-in').click());
    await settle();
    expect(view.textContent).toContain('The request could not be completed.');
    expect(view.textContent).not.toContain('Private Previous');
    expect(view.querySelector('#profile-full-name')).toBeNull();
  });

  it('drops a held answer after sign-out and a new sign-in, even when the same user object is reused', async () => {
    const held = deferred<Response>();
    let reads = 0;
    const { source: base } = source((_path, init) => {
      if (init.method === 'PUT') return held.promise;
      reads += 1;
      return Response.json(reads === 1 ? profile : { ...profile, fullName: 'New Session' });
    });
    const session = createSessionSource({
      ...base, signIn: vi.fn().mockResolvedValue(signedInResponse), signOut: vi.fn().mockResolvedValue(undefined),
    });
    const view = await renderWithSession(<><ProfileForm /><SessionControls /></>, session);
    setInputValue(view, '#profile-full-name', 'Old Draft');
    await submitForm(view);
    await act(async () => requiredElement<HTMLButtonElement>(view, '#test-sign-out').click());
    await settle();
    await act(async () => requiredElement<HTMLButtonElement>(view, '#test-sign-in').click());
    await settle();
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').value).toBe('New Session');
    await act(async () => held.resolve(Response.json({ ...profile, fullName: 'Old Draft', version: 1 })));
    await settle();
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').value).toBe('New Session');
  });

  it('shows a loading status until GET finishes, then an unchanged profile cannot be saved', async () => {
    const held = deferred<Response>();
    const { calls, source: session } = source(() => held.promise);
    const view = await renderWithSession(createElement(ProfileForm), session);
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Loading your profile…');
    expect(view.querySelector('#profile-full-name')).toBeNull();
    await act(async () => held.resolve(Response.json(profile)));
    await settle();
    expect(view.textContent).not.toContain('Verified');
    expect(view.querySelector('dialog')).toBeNull();
    expect(requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').disabled).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('adopts normalized save fields and version as the next baseline and focuses the saved notice', async () => {
    let saves = 0;
    const { calls, source: session } = source((_path, init) => {
      if (init.method === 'GET') return Response.json(profile);
      saves += 1;
      return Response.json({ ...profile, fullName: saves === 1 ? 'Sana Akter' : 'Next Name',
        email: 'sana@example.test', dateOfBirth: '2000-01-02', version: saves });
    });
    const view = await renderWithSession(createElement(ProfileForm), session);
    setInputValue(view, '#profile-full-name', '  Sana  Akter  ');
    setInputValue(view, '#profile-email', 'SANA@example.test');
    setInputValue(view, '#profile-current-password', 'synthetic-password');
    setInputValue(view, '#profile-date-of-birth', '2000-01-02');
    await submitForm(view);
    await settle();
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').value).toBe('Sana Akter');
    expect(requiredElement<HTMLInputElement>(view, '#profile-email').value).toBe('sana@example.test');
    expect(requiredElement<HTMLInputElement>(view, '#profile-date-of-birth').value).toBe('2000-01-02');
    expect(requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').disabled).toBe(true);
    const saved = requiredElement(view, '[role="status"]');
    expect(saved.textContent).toBe('Profile saved.');
    expect(document.activeElement).toBe(saved);
    setInputValue(view, '#profile-full-name', 'Next Name');
    await submitForm(view);
    await settle();
    const puts = calls.filter(({ init }) => init.method === 'PUT');
    expect(JSON.parse(String(puts[0].init.body))).toEqual({ fullName: 'Sana  Akter',
      email: 'SANA@example.test', mobile: '01700000000', dateOfBirth: '2000-01-02', version: 0, currentPassword: 'synthetic-password' });
    expect(JSON.parse(String(puts[1].init.body)).version).toBe(1);
  });

  it.each([
    ['DUPLICATE_USER', 409, 'The username, mobile number or email is already in use.'],
    ['INVALID_REQUEST', 400, 'Check your details and try again.'],
  ])('keeps the draft and displays bounded %s save copy', async (code, status, copy) => {
    const { source: session } = source((_path, init) => init.method === 'GET' ? Response.json(profile)
      : Response.json({ code, message: 'private server detail' }, { status }));
    const view = await renderWithSession(createElement(ProfileForm), session);
    setInputValue(view, '#profile-email', 'sana@example.test');
    setInputValue(view, '#profile-current-password', 'synthetic-password');
    await submitForm(view);
    await settle();
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(copy);
    expect(view.textContent).not.toContain('private server detail');
    expect(requiredElement<HTMLInputElement>(view, '#profile-email').value).toBe('sana@example.test');
    expect(requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').disabled).toBe(false);
  });

  it('offers Reload after a failed GET and replaces the error with the recovered profile', async () => {
    let reads = 0;
    const { source: session } = source(() => ++reads === 1
      ? Response.json({ code: 'INTERNAL_ERROR', message: 'private server detail' }, { status: 500 })
      : Response.json({ ...profile, fullName: 'Recovered Name' }));
    const view = await renderWithSession(createElement(ProfileForm), session);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('The request could not be completed.');
    expect(view.querySelector('#profile-full-name')).toBeNull();
    await act(async () => [...view.querySelectorAll('button')].find((button) => button.textContent === 'Reload')?.click());
    await settle();
    expect(reads).toBe(2);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').value).toBe('Recovered Name');
  });

  it('reloads the newer profile after a stale save and submits a later edit with that version', async () => {
    let reads = 0;
    let saves = 0;
    const newer = { ...profile, fullName: 'Other Tab', version: 4 };
    const { calls, source: session } = source((_path, init) => {
      if (init.method === 'GET') return Response.json(++reads === 1 ? profile : newer);
      return ++saves === 1 ? Response.json({ code: 'STALE_UPDATE' }, { status: 409 })
        : Response.json({ ...newer, fullName: 'After Reload', version: 5 });
    });
    const view = await renderWithSession(createElement(ProfileForm), session);
    setInputValue(view, '#profile-full-name', 'Old Draft');
    await submitForm(view);
    await settle();
    expect(document.activeElement).toBe(requiredElement(view, '[role="alert"]'));
    await act(async () => [...view.querySelectorAll('button')].find((button) => button.textContent === 'Reload')?.click());
    await settle();
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').value).toBe('Other Tab');
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').disabled).toBe(true);
    setInputValue(view, '#profile-full-name', 'After Reload');
    await submitForm(view);
    await settle();
    expect(JSON.parse(String(calls.filter(({ init }) => init.method === 'PUT')[1].init.body)).version).toBe(4);
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Profile saved.');
  });

  it.each([
    ['full-name', 'x'.repeat(101), 'Enter a name of up to 100 characters.'],
    ['full-name', 'A' + ' '.repeat(100) + 'B', 'Enter a name of up to 100 characters.'],
    ['email', 'not-an-email', 'Enter a valid email address, or leave it empty.'],
    ['mobile', '0170000000', 'Enter an 11-digit mobile number.'],
    ['mobile', '', 'Enter an 11-digit mobile number.'],
    ['date-of-birth', '1899-12-31', 'Enter a date from 1 January 1900 to today.'],
    ['date-of-birth', '9999-12-31', 'Enter a date from 1 January 1900 to today.'],
  ])('refuses invalid %s before sending a save and links its field error', async (field, value, copy) => {
    const { calls, source: session } = source(() => Response.json(profile));
    const view = await renderWithSession(createElement(ProfileForm), session);
    const selector = `#profile-${field}`;
    setInputValue(view, selector, value);
    await submitForm(view);
    await settle();
    const input = requiredElement<HTMLInputElement>(view, selector);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(requiredElement(view, `#${input.getAttribute('aria-describedby')}`).textContent).toBe(copy);
    expect(document.activeElement).toBe(input);
    expect(calls.filter(({ init }) => init.method === 'PUT')).toHaveLength(0);
  });

  it('focuses the first invalid field after its error is linked, and limits Full name to 100 characters', async () => {
    const { source: session } = source(() => Response.json(profile));
    const view = await renderWithSession(createElement(ProfileForm), session);
    expect(requiredElement<HTMLInputElement>(view, '#profile-full-name').maxLength).toBe(100);
    setInputValue(view, '#profile-email', 'bad@');
    setInputValue(view, '#profile-date-of-birth', '9999-12-31');
    const email = requiredElement<HTMLInputElement>(view, '#profile-email');
    let describedAtFocus: string | null = null;
    email.addEventListener('focus', () => { describedAtFocus = email.getAttribute('aria-describedby'); });
    await submitForm(view);
    await settle();
    expect(document.activeElement).toBe(email);
    expect(describedAtFocus).toBe('profile-email-error');
    expect(requiredElement(view, '#profile-date-of-birth').getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps the current mobile visible but read-only when a loaded account is closing', async () => {
    const { source: session } = source(() => Response.json({ ...profile, accountState: 'CLOSURE_REQUESTED' }));
    const view = await renderWithSession(createElement(ProfileForm), session);
    expect(requiredElement<HTMLInputElement>(view, '#profile-mobile').value).toBe('01700000000');
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Your account is closing.');
    expect(document.activeElement?.textContent).not.toBe('Your account is closing.');
    for (const input of view.querySelectorAll('input')) expect(input.disabled).toBe(true);
    for (const button of view.querySelectorAll('button')) expect(button.disabled).toBe(true);
  });
});

it('requires the current password only for a normalized email change and clears refused passwords', async () => {
  const saved = { ...profile, email: 'sana@example.test' };
  const { source: session, calls } = source((_path, init) => init.method === 'PUT'
    ? Response.json({ code: 'CURRENT_PASSWORD_INVALID' }, { status: 400 }) : Response.json(saved));
  const view = await renderWithSession(createElement(ProfileForm), session);
  setInputValue(view, '#profile-email', ' SANA@example.test ');
  expect(view.querySelector('#profile-current-password')).toBeNull();
  setInputValue(view, '#profile-email', 'new@example.test');
  await submitForm(view);
  expect(calls.filter(({ init }) => init.method === 'PUT')).toHaveLength(0);
  expect(document.activeElement).toBe(requiredElement(view, '#profile-current-password'));
  setInputValue(view, '#profile-current-password', ' wrong password ');
  await submitForm(view); await settle();
  expect(JSON.parse(String(calls.find(({ init }) => init.method === 'PUT')!.init.body)).currentPassword).toBe(' wrong password ');
  expect(requiredElement<HTMLInputElement>(view, '#profile-current-password').value).toBe('');
  expect(requiredElement(view, '#profile-current-password').getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(requiredElement(view, '#profile-current-password'));
  expect(view.querySelector('[role="alert"]')).toBeNull();
});

it.each(['saved', 'STALE_UPDATE', 'DUPLICATE_USER', 'TOO_MANY_ATTEMPTS'])('clears the current password after %s', async (outcome) => {
  const saved = { ...profile, email: 'sana@example.test' };
  const { source: session } = source((_path, init) => {
    if (init.method === 'GET') return Response.json(saved);
    return outcome === 'saved' ? Response.json({ ...saved, email: 'new@example.test', version: 1 })
      : Response.json({ code: outcome }, { status: outcome === 'TOO_MANY_ATTEMPTS' ? 429 : 409 });
  });
  const view = await renderWithSession(createElement(ProfileForm), session);
  setInputValue(view, '#profile-email', 'new@example.test'); setInputValue(view, '#profile-current-password', 'secret word');
  await submitForm(view); await settle();
  if (outcome === 'saved') {
    expect(view.querySelector('#profile-current-password')).toBeNull();
    setInputValue(view, '#profile-email', 'next@example.test');
  }
  expect(requiredElement<HTMLInputElement>(view, '#profile-current-password').value).toBe('');
  if (outcome === 'TOO_MANY_ATTEMPTS') expect(requiredElement(view, '[role=alert]').textContent).toBe('Too many attempts. Try again later.');
});

it('requires a password to clear email, hides it when reverted, and rejects blank passwords', async () => {
  const saved = { ...profile, email: 'sana@example.test' };
  const { source: session, calls } = source(() => Response.json(saved));
  const view = await renderWithSession(createElement(ProfileForm), session);
  setInputValue(view, '#profile-email', '');
  expect(view.querySelector('#profile-current-password')).not.toBeNull();
  setInputValue(view, '#profile-current-password', '   '); await submitForm(view);
  expect(calls.filter(({ init }) => init.method === 'PUT')).toHaveLength(0);
  expect(requiredElement(view, '#profile-current-password').getAttribute('aria-describedby')).toBe('profile-current-password-error');
  setInputValue(view, '#profile-email', saved.email);
  expect(view.querySelector('#profile-current-password')).toBeNull();
});

describe('ProfileForm mobile change', () => {
  const newMobile = '01800000001';

  it('asks for the current password only when the trimmed mobile differs, and sends nothing without it', async () => {
    const { source: session, calls } = source(() => Response.json(profile));
    const view = await renderWithSession(createElement(ProfileForm), session);
    expect(requiredElement<HTMLInputElement>(view, '#profile-mobile').type).toBe('tel');
    setInputValue(view, '#profile-mobile', ' 01700000000 ');
    expect(view.querySelector('#profile-current-password')).toBeNull();
    setInputValue(view, '#profile-mobile', newMobile);
    expect(requiredElement(view, 'label[for="profile-current-password"]').textContent).toBe('Current password');
    await submitForm(view);
    expect(calls.filter(({ init }) => init.method === 'PUT')).toHaveLength(0);
    const password = requiredElement<HTMLInputElement>(view, '#profile-current-password');
    expect(document.activeElement).toBe(password);
    expect(requiredElement(view, `#${password.getAttribute('aria-describedby')}`).textContent)
      .toBe('Enter your current password to change your email or mobile.');
    setInputValue(view, '#profile-mobile', profile.mobile);
    expect(view.querySelector('#profile-current-password')).toBeNull();
  });

  it('saves a new mobile with the current password and shows the updated profile at once', async () => {
    const { source: session, calls } = source((_path, init) => init.method === 'PUT'
      ? Response.json({ ...profile, mobile: newMobile, version: 1 }) : Response.json(profile));
    const view = await renderWithSession(createElement(ProfileForm), session);
    setInputValue(view, '#profile-mobile', ` ${newMobile} `);
    setInputValue(view, '#profile-current-password', 'synthetic-password');
    await submitForm(view); await settle();
    expect(JSON.parse(String(calls.find(({ init }) => init.method === 'PUT')!.init.body))).toEqual({
      fullName: null, email: null, mobile: newMobile, dateOfBirth: null, version: 0, currentPassword: 'synthetic-password',
    });
    expect(requiredElement<HTMLInputElement>(view, '#profile-mobile').value).toBe(newMobile);
    expect(view.querySelector('#profile-current-password')).toBeNull();
    const saved = requiredElement(view, '[role="status"]');
    expect(saved.textContent).toBe('Profile saved.');
    expect(document.activeElement).toBe(saved);
    expect(requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').disabled).toBe(true);
  });

  it('keeps the new mobile and marks the password field when the current password is wrong', async () => {
    const { source: session } = source((_path, init) => init.method === 'PUT'
      ? Response.json({ code: 'CURRENT_PASSWORD_INVALID', message: 'private detail' }, { status: 400 }) : Response.json(profile));
    const view = await renderWithSession(createElement(ProfileForm), session);
    setInputValue(view, '#profile-mobile', newMobile);
    setInputValue(view, '#profile-current-password', 'wrong-password');
    await submitForm(view); await settle();
    const password = requiredElement<HTMLInputElement>(view, '#profile-current-password');
    expect(password.value).toBe('');
    expect(password.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(password);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(requiredElement<HTMLInputElement>(view, '#profile-mobile').value).toBe(newMobile);
    expect(view.textContent).not.toContain('private detail');
  });

  it.each([
    ['DUPLICATE_USER', 409, 'The username, mobile number or email is already in use.'],
    ['STALE_UPDATE', 409, 'This record changed after you opened it. Reload and try again.'],
    ['TOO_MANY_ATTEMPTS', 429, 'Too many attempts. Try again later.'],
  ])('keeps the mobile draft and shows bounded %s copy', async (code, status, copy) => {
    const { source: session } = source((_path, init) => init.method === 'PUT'
      ? Response.json({ code, message: 'private detail' }, { status }) : Response.json(profile));
    const view = await renderWithSession(createElement(ProfileForm), session);
    setInputValue(view, '#profile-mobile', newMobile);
    setInputValue(view, '#profile-current-password', 'synthetic-password');
    await submitForm(view); await settle();
    const alert = requiredElement(view, '[role="alert"]');
    expect(alert.textContent).toBe(copy);
    expect(document.activeElement).toBe(alert);
    expect(requiredElement<HTMLInputElement>(view, '#profile-mobile').value).toBe(newMobile);
    expect(requiredElement<HTMLInputElement>(view, '#profile-current-password').value).toBe('');
    expect([...view.querySelectorAll('button')].some((button) => button.textContent === 'Reload')).toBe(code === 'STALE_UPDATE');
  });
});
