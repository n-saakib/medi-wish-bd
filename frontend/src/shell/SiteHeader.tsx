'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { CartLink } from '../cart/CartLink';
import { HeaderSearch } from '../storefront/HeaderSearch';
import { Icon } from './Icon';
import { LanguageSwitch } from './LanguageSwitch';
import { Logo } from './Logo';

/**
 * Store header: logo, the search box, then the Track order link (to `/track`, for every visitor), a Sign in link, or
 * the signed-in username linking to the account page, and the cart link. Track order and the cart link show even while
 * the session restores.
 */
export function SiteHeader() {
  const t = useTranslations('header');
  const { profile, restoring } = useSession();
  return (
    <header className="site-header">
      <div className="container bar">
        <Logo />
        <HeaderSearch />
        <nav className="header-actions" aria-label={t('accountNav')}>
          <Link className="header-link" href="/track">
            <Icon name="truck" /><span className="label-text">{t('trackOrder')}</span>
          </Link>
          {!restoring && (
            <Link className="header-link" href={profile ? '/account' : '/sign-in'}>
              <Icon name="user" /><span className="label-text">{profile ? profile.username : t('signIn')}</span>
            </Link>
          )}
          <LanguageSwitch />
          <CartLink />
        </nav>
      </div>
    </header>
  );
}
