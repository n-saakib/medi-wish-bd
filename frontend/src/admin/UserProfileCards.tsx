'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { loadProfile, type ProfileDetail } from '../lib/adminProfiles';
import { ApiError } from '../lib/api';
import { formatDate } from '../lib/dateTime';
import { Alert } from '../shell/Alert';

type Failure = 'accessDenied' | 'notFound' | 'genericError';
/** Read-only Admin view; the role detail controls when these independently authorized cards mount. */
export function UserProfileCards({ userId }: { userId: string }) {
  const t = useTranslations('adminProfiles');
  const locale = useLocale() as Locale;
  const users = useTranslations('adminUsers');
  const session = useSession();
  useSessionRedirect('staff');
  const staffSession = session.profile !== null && session.staff === true && !session.signingOut;
  const { authenticatedFetch } = session;
  const [loaded, setLoaded] = useState<{ id: string; data?: ProfileDetail; failure?: Failure } | null>(null);
  const [reloads, setReloads] = useState(0);
  function retry() { setLoaded(null); setReloads((value) => value + 1); }
  useEffect(() => {
    if (!staffSession) return;
    let current = true;
    loadProfile({ authenticatedFetch }, userId).then(
      (data) => { if (current) setLoaded({ id: userId, data }); },
      (reason: unknown) => {
        if (!current) return;
        const code = reason instanceof ApiError ? reason.code : undefined;
        setLoaded({ id: userId, failure: code === 'ACCESS_DENIED' ? 'accessDenied' : code === 'NOT_FOUND' ? 'notFound' : 'genericError' });
      },
    );
    return () => { current = false; };
  }, [authenticatedFetch, userId, staffSession, reloads]);
  if (!staffSession) return null;
  const current = loaded?.id === userId ? loaded : null;
  if (current?.failure === 'accessDenied') return <Alert tone="danger" focusOnShow>{t('accessDenied')}</Alert>;
  if (current?.failure) return <Alert tone="danger">{users(current.failure)}{current.failure === 'genericError' && <>
    {' '}<button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
  </>}</Alert>;
  const data = current?.data;
  if (!data) return <p role="status" className="muted">{t('loadingProfile')}</p>;
  return <>
    <section className="card" aria-labelledby="admin-profile-heading">
      <div className="card-head row-between"><h2 id="admin-profile-heading">{t('profile')}</h2><span className="small muted">{t('adminOnly')}</span></div>
      <div className="card-body"><dl className="dl">
        <dt>{t('fullName')}</dt><dd>{data.fullName ?? t('notProvided')}</dd>
        <dt>{t('mobile')}</dt><dd>{data.mobile}</dd>
        <dt>{t('email')}</dt><dd>{data.email ?? t('notProvided')}</dd>
        <dt>{t('dateOfBirth')}</dt><dd>{data.dateOfBirth ? formatDate(data.dateOfBirth, locale) : t('notProvided')}</dd>
        <dt>{t('account')}</dt><dd><span className={`chip ${data.accountState === 'ACTIVE' ? 'chip-success' : 'chip-warn'}`}>{t(`accountStates.${data.accountState}`)}</span></dd>
      </dl></div>
    </section>
    <section className="card" aria-labelledby="admin-profile-addresses-heading">
      <div className="card-head"><h2 id="admin-profile-addresses-heading">{t('addresses')}</h2></div>
      <div className="card-body">{data.addresses.length === 0 ? <p>{t('noAddresses')}</p>
        : data.addresses.map((address) => <p className="address-card" key={address.id}>
          {address.label !== null && <><strong>{address.label}</strong><br /></>}
          {address.addressLine}, {address.city}<br />{address.recipientName} · {address.mobile}
          {address.isDefault && <> <span className="chip chip-brand">{t('default')}</span></>}
        </p>)}</div>
    </section>
  </>;
}
