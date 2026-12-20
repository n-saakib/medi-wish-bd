'use client';

import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { Icon } from './Icon';
import { LanguageSwitch } from './LanguageSwitch';
import { Logo } from './Logo';

/** Staff header: the logo and, once a session is known, a sign-out button. Staff navigation stays the links on the staff home (Ticket 48 OQ2). */
export function StaffHeader() {
  const t = useTranslations('header');
  const { profile, signingOut, signOut } = useSession();
  return (
    <header className="staff-top">
      <div className="container">
        <Logo />
        <div className="row">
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
