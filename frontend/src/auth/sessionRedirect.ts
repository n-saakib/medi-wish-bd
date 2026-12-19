'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { isDeliveryRole } from '../lib/session';
import { useSession, type SessionState } from './SessionProvider';

/**
 * `guest` pages (sign-in, register) are only for signed-out visitors; `account` needs a session; `staff` needs a
 * session that may use the staff area; `delivery` (Ticket 40 D21) needs a DeliveryPerson or higher role.
 */
export type SessionGuard = 'guest' | 'account' | 'staff' | 'delivery';

/**
 * Where a page should send the visitor, or null to stay. Nothing moves until the refresh-cookie
 * restore has finished, because the session is only known in the browser.
 */
export function sessionRedirect(guard: SessionGuard, state: SessionState): string | null {
  if (state.restoring) return null;
  if (state.profile) {
    if (guard === 'account' || (guard === 'staff' && state.staff)) return null;
    if (guard === 'delivery') return isDeliveryRole(state.profile.role) ? null : '/account';
    // A signed-in visitor on a guest page, or a non-staff session on a staff page, goes to their own area: a
    // DeliveryPerson's is the account page, which links to My deliveries.
    return state.staff ? '/staff' : '/account';
  }
  if (guard === 'guest' || state.signingOut) return null;
  if (guard !== 'account') return '/sign-in';
  return state.notice === 'signedOut' || state.notice === 'signOutError' || state.notice === 'accountClosed' ? '/' : '/sign-in';
}

export function useSessionRedirect(guard: SessionGuard): void {
  const session = useSession();
  const router = useRouter();
  const target = sessionRedirect(guard, session);
  useEffect(() => {
    if (target) router.replace(target);
  }, [router, target]);
}
