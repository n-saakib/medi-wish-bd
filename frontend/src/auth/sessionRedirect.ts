'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession, type SessionState } from './SessionProvider';

/**
 * `guest` pages (sign-in, register) are only for signed-out visitors; `account` needs a session; `staff` needs a
 * session that may use the staff area.
 */
export type SessionGuard = 'guest' | 'account' | 'staff';

/**
 * Where a page should send the visitor, or null to stay. Nothing moves until the refresh-cookie
 * restore has finished, because the session is only known in the browser.
 */
export function sessionRedirect(guard: SessionGuard, state: SessionState): string | null {
  if (state.restoring) return null;
  if (state.profile) {
    if (guard === 'account' || (guard === 'staff' && state.staff)) return null;
    // A signed-in visitor on a guest page, or a non-staff session on a staff page, goes to their own area.
    return state.staff ? '/staff' : '/account';
  }
  if (guard === 'guest' || state.signingOut) return null;
  if (guard !== 'account') return '/sign-in';
  return state.notice === 'signedOut' || state.notice === 'signOutError' ? '/' : '/sign-in';
}

export function useSessionRedirect(guard: SessionGuard): void {
  const session = useSession();
  const router = useRouter();
  const target = sessionRedirect(guard, session);
  useEffect(() => {
    if (target) router.replace(target);
  }, [router, target]);
}
