'use client';

import { useEffect } from 'react';
import { useSession } from '../auth/SessionProvider';
import { reloadAccountCart, resetAccountCart, syncAccountCart } from './accountCartStore';

/**
 * Renders nothing. Whenever a session exists for a new session generation (sign-in, registration, a restored session)
 * it starts that session's account cart, merging the tab's guest lines first (E4); without a session it forgets the
 * account cart and never calls the API. While signed in, the cart is read again when the tab becomes visible (E11).
 */
export function AccountCartSync() {
  const { profile, signingOut, generation, authenticatedFetch } = useSession();
  const active = profile !== null && !signingOut;

  useEffect(() => {
    if (active) syncAccountCart({ authenticatedFetch }, generation);
    else resetAccountCart();
  }, [active, generation, authenticatedFetch]);

  useEffect(() => {
    if (!active) return undefined;
    const reload = () => {
      if (document.visibilityState === 'visible') reloadAccountCart();
    };
    document.addEventListener('visibilitychange', reload);
    return () => document.removeEventListener('visibilitychange', reload);
  }, [active]);

  return null;
}
