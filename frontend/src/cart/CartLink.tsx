'use client';

import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { Icon } from '../shell/Icon';
import { useActiveCart } from './useCart';

/**
 * The header's cart link: the cart icon, a visible "Cart" text that stays at every width, and a count dot for the
 * number of Products (lines) once there is at least one, drawn on the icon's top-right corner so it never covers the
 * text. Its accessible name carries the count. Signed in it counts the account cart, 0 until that has loaded.
 */
export function CartLink() {
  const t = useTranslations('cart');
  const format = useFormatter();
  const { count } = useActiveCart();
  return (
    <Link className="header-link cart-link" href="/cart" aria-label={t('headerCount', { count })}>
      <span className="cart-icon">
        <Icon name="cart" />
        {count > 0 && <span className="count-dot" aria-hidden="true">{format.number(count, { useGrouping: false })}</span>}
      </span>
      <span className="cart-link-text">{t('headerLink')}</span>
    </Link>
  );
}
