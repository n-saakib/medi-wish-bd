import { describe, expect, it } from 'vitest';
import { initialSessionState, type SessionNotice, type SessionState } from '../src/auth/SessionProvider';
import { sessionRedirect } from '../src/auth/sessionRedirect';
import { signedInUser } from './fakeApi';

// Ticket 47 U-F3: where a page sends a visitor whose account was just closed. The older rows of `sessionRedirect`
// (sign-out, expiry, guards) stay in `SessionProvider.test.ts`.

const restored: SessionState = { ...initialSessionState, restoring: false };
const closedNotice: SessionNotice = 'accountClosed';

describe('sessionRedirect after a completed account closure', () => {
  it('sends the account page home, like a sign-out, not to sign-in, once the account is closed', () => {
    expect(sessionRedirect('account', { ...restored, notice: closedNotice })).toBe('/');
  });

  it('still sends the staff area to sign-in whatever the notice', () => {
    expect(sessionRedirect('staff', { ...restored, notice: closedNotice })).toBe('/sign-in');
  });

  it('keeps a guest page where it is and waits for the restore, whatever the notice', () => {
    expect(sessionRedirect('guest', { ...restored, notice: closedNotice })).toBeNull();
    expect(sessionRedirect('account', { ...initialSessionState, notice: closedNotice })).toBeNull();
  });

  it('does not move a signed-in visitor, so a notice cannot send a live session away from the account page', () => {
    expect(sessionRedirect('account', { ...restored, profile: signedInUser, staff: false, notice: closedNotice })).toBeNull();
  });
});
