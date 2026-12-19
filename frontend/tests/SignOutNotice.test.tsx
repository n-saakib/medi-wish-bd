// @vitest-environment jsdom

import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignOutNotice } from '../src/auth/SignOutNotice';
import { useSession, type SessionContextValue } from '../src/auth/SessionProvider';
import { restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

// Ticket 47 U-F3: the notice the home page shows after an account closure. The signed-out and sign-out-error notices are
// covered with the account page in `AccountSummary.test.ts`.

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => '/' }));

afterEach(unmountAll);

/** Mounts the notice beside a probe that holds the session, so a test can end the session the way the closure page does. */
async function mountNotice(signOut = vi.fn().mockResolvedValue(undefined)) {
  let latest: SessionContextValue | undefined;
  function Probe() {
    latest = useSession();
    return null;
  }
  const view = await renderWithSession(
    createElement('div', null, createElement(SignOutNotice), createElement(Probe)),
    createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer), signOut }),
  );
  return { view, signOut, session: () => latest as SessionContextValue };
}

describe('SignOutNotice after a completed account closure', () => {
  it('shows nothing before any sign-out', async () => {
    const { view } = await mountNotice();
    expect(view.querySelector('[role="status"], [role="alert"]')).toBeNull();
  });

  it('shows the closed message as a success status with focus, not the signed-out one', async () => {
    const { view, session } = await mountNotice();
    await act(async () => session().signOut({ notice: 'accountClosed' }));
    await settle();

    const notice = requiredElement(view, '[role="status"]');
    expect(notice.textContent).toBe('Your account is closed. We deleted your profile, addresses and cart.');
    expect(notice.className).toBe('alert alert-success');
    expect(document.activeElement).toBe(notice);
    expect(view.textContent).not.toContain('You have been signed out.');
    expect(view.querySelector('button')).toBeNull();
    expect(view.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows the same closed message, with no retry, when the logout call failed, because every session is already revoked', async () => {
    const { view, session } = await mountNotice(vi.fn().mockRejectedValue(new Error('private failure detail')));
    await act(async () => session().signOut({ notice: 'accountClosed' }));
    await settle();

    expect(requiredElement(view, '[role="status"]').textContent).toBe('Your account is closed. We deleted your profile, addresses and cart.');
    expect(view.textContent).not.toContain('Sign-out could not be completed');
    expect(view.querySelector('button')).toBeNull();
  });

  it('still shows the signed-out message for an ordinary sign-out', async () => {
    const { view, session } = await mountNotice();
    await act(async () => session().signOut());
    await settle();
    expect(requiredElement(view, '[role="status"]').textContent).toBe('You have been signed out.');
  });
});
