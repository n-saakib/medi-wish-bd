'use client';

import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { Icon } from './Icon';
import { LanguageSwitch } from './LanguageSwitch';
import { Logo } from './Logo';

/** Delivery header (Ticket 40 §8): the logo and, once a session is known, the username and a sign-out button. */
export function DeliveryHeader() {
  const t = useTranslations('header');
  const { profile, signingOut, signOut } = useSession();
  return (
    <header className="delivery-top">
      <div className="container">
        <Logo />
        <div className="row">
          {profile && <span className="small username" title={profile.username}>{profile.username}</span>}
          <LanguageSwitch />
          {profile && (
            <button className="icon-btn" type="button" aria-label={t('signOut')} title={t('signOut')}
              onClick={() => void signOut()} disabled={signingOut}>
              <Icon name="logout" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
