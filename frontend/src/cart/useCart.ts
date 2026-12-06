'use client';

import { useOptionalSession } from '../auth/SessionProvider';
import { publicIdPattern } from '../lib/publicCards';
import { setAccountQuantity, useAccountCart, type CartFailure } from './accountCartStore';
import {
  addToCart, maxCartLines, maxLineQuantity, removeFromCart, setCartQuantity, useCart, type AddOutcome, type ShownProduct,
} from './cartStore';

export type ActiveLine = { productId: string; quantity: number };
export type ActiveAddOutcome = AddOutcome | 'closing';
export type ActiveCart = {
  /** Signed in (and not signing out): the account cart; otherwise the tab's guest cart. */
  account: boolean;
  /** The lines, or `null` while they are not known (hydration, or the account cart is loading or failed to load). */
  lines: ActiveLine[] | null;
  count: number;
  /** The account cart is loading: **Add** waits. */
  loading: boolean;
  /** The account cart could not be read: **Add** waits for **Try again** on `/cart`. */
  failed: boolean;
  closing: boolean;
  failure: CartFailure | null;
  add(productId: string, quantity: number, shown: ShownProduct): ActiveAddOutcome;
  setQuantity(productId: string, quantity: number): void;
  remove(productId: string): void;
};

const validQuantity = (quantity: number) => Number.isInteger(quantity) && quantity >= 1 && quantity <= maxLineQuantity;

/**
 * The one cart the storefront uses (E1): the guest cart while signed out, the account cart while signed in. In
 * account mode the lines are unknown until the session's cart has loaded, the count is 0 until then, and **Add**
 * computes the absolute quantity from the loaded copy, with the same `capped` and `full` outcomes as the guest cart.
 */
export function useActiveCart(): ActiveCart {
  const session = useOptionalSession();
  const guest = useCart();
  const store = useAccountCart();
  const account = session !== null && session.profile !== null && !session.signingOut;

  if (!account) {
    return {
      account: false, lines: guest, count: guest?.length ?? 0, loading: false, failed: false, closing: false, failure: null,
      add: addToCart, setQuantity: setCartQuantity, remove: removeFromCart,
    };
  }

  const current = store.generation === session.generation;
  const lines = current && store.status === 'ready' ? store.lines : null;
  return {
    account: true,
    lines,
    count: lines?.length ?? 0,
    loading: !current || store.status === 'idle' || store.status === 'loading',
    failed: current && store.status === 'failed',
    closing: current && store.closing,
    failure: current ? store.failure : null,
    add(productId, quantity, shown) {
      const id = productId.toLowerCase();
      if (!publicIdPattern.test(id) || !validQuantity(quantity) || !lines) return 'invalid';
      if (store.closing) return 'closing';
      const held = lines.find((line) => line.productId === id);
      if (!held && lines.length >= maxCartLines) return 'full';
      const wanted = (held?.quantity ?? 0) + quantity;
      const next = Math.min(maxLineQuantity, wanted);
      if (next !== held?.quantity) setAccountQuantity(id, next, shown);
      return wanted > maxLineQuantity ? 'capped' : 'added';
    },
    setQuantity(productId, quantity) {
      if (Number.isInteger(quantity)) setAccountQuantity(productId, Math.min(maxLineQuantity, Math.max(1, quantity)));
    },
    remove(productId) {
      setAccountQuantity(productId, 0);
    },
  };
}
