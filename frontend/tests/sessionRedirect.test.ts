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

  it('is unchanged for the other notices of the account page', () => {
    expect(sessionRedirect('account', { ...restored, notice: 'signedOut' })).toBe('/');
    expect(sessionRedirect('account', { ...restored, notice: 'signOutError' })).toBe('/');
    expect(sessionRedirect('account', { ...restored, notice: 'sessionExpired' })).toBe('/sign-in');
    expect(sessionRedirect('account', { ...restored, notice: null })).toBe('/sign-in');
  });

  it.each(['staff', 'delivery'] as const)('still sends the %s area to sign-in whatever the notice', (guard) => {
    expect(sessionRedirect(guard, { ...restored, notice: closedNotice })).toBe('/sign-in');
  });

  it('keeps a guest page where it is and waits for the restore, whatever the notice', () => {
    expect(sessionRedirect('guest', { ...restored, notice: closedNotice })).toBeNull();
    expect(sessionRedirect('account', { ...initialSessionState, notice: closedNotice })).toBeNull();
  });

  it('does not move a signed-in visitor, so a notice cannot send a live session away from the account page', () => {
    expect(sessionRedirect('account', { ...restored, profile: signedInUser, staff: false, notice: closedNotice })).toBeNull();
  });

  it('does not move anyone while the sign-out is pending', () => {
    expect(sessionRedirect('account', { ...restored, signingOut: true, notice: closedNotice })).toBeNull();
  });
});
