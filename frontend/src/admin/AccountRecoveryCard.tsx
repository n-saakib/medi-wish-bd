'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { loadRecoveryOverview, type RecoveryOverview } from '../lib/accountRecovery';
import { ApiError } from '../lib/api';
import { formatDateTime } from '../lib/dateTime';
import { Alert } from '../shell/Alert';
import { AccountRecoveryDialog } from './AccountRecoveryDialog';

/**
 * The Admin's Account recovery card on a User's detail page. Mounted inside the role form after the Admin-only role
 * detail loads; the API still authorizes every request. A denial renders nothing, as the page already shows it.
 */
export function AccountRecoveryCard({ userId }: { userId: string }) {
  const t = useTranslations('accountRecovery');
  const locale = useLocale() as Locale;
  const session = useSession();
  const staffSession = session.profile !== null && session.staff === true && !session.signingOut;
  const { authenticatedFetch } = session;
  const [loaded, setLoaded] = useState<{ data?: RecoveryOverview; failure?: 'accessDenied' | 'loadError' } | null>(null);
  const [reloads, setReloads] = useState(0);
  const [checking, setChecking] = useState(false);
  const start = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!staffSession) return;
    let current = true;
    loadRecoveryOverview({ authenticatedFetch }, userId).then(
      (data) => {
        if (!current) return;
        // A reload that drops the focused Start button moves focus to the heading instead of the page body.
        if (data.eligibility !== 'ELIGIBLE' && document.activeElement === start.current) heading.current?.focus();
        setLoaded({ data });
      },
      (reason: unknown) => {
        if (current) setLoaded({ failure: reason instanceof ApiError && reason.code === 'ACCESS_DENIED' ? 'accessDenied' : 'loadError' });
      },
    );
    return () => { current = false; };
  }, [authenticatedFetch, userId, staffSession, reloads]);

  const returnFocus = useCallback(() => start.current?.focus(), []);
  // A reload keeps the loaded card, and its Start button for focus, until the new overview replaces it.
  const closeCheck = useCallback((reload: boolean) => {
    setChecking(false);
    if (reload) setReloads((value) => value + 1);
  }, []);
  // Retry unmounts its own button, so focus moves to the heading instead of the page body.
  function retry() { heading.current?.focus(); setLoaded(null); setReloads((value) => value + 1); }

  if (!staffSession) return null;
  if (loaded?.failure === 'accessDenied') return null;
  const data = loaded?.data;
  return <section className="card" aria-labelledby="account-recovery-heading">
    <div className="card-head row-between">
      <h2 ref={heading} id="account-recovery-heading" tabIndex={-1}>{t('heading')}</h2>
      {data?.eligibility === 'ELIGIBLE' && data.pendingCodeExpiresAt && <span className="chip chip-warn">{t('pendingCode', { time: formatDateTime(data.pendingCodeExpiresAt, locale) })}</span>}
    </div>
    <div className="card-body stack">
      {loaded?.failure ? <Alert tone="danger">{t('loadError')}{' '}
        <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button></Alert>
        : !data ? <p role="status" className="muted mb-0">{t('loading')}</p>
        : <>
          <p className="muted mb-0">{t(data.eligibility === 'ELIGIBLE' ? 'hint' : data.eligibility === 'SELF' ? 'self' : 'notCustomer')}</p>
          {data.checks.length === 0 ? <p className="muted mb-0">{t('empty')}</p>
            : <details className="recovery-history">
              <summary>{t('history')}</summary>
              <ol className="timeline small">{data.checks.map((check) => <li key={check.checkId} className={check.outcome === 'VERIFIED' ? undefined : 'is-muted'}>
                <strong>{t(`outcomes.${check.outcome}`)}</strong>
                <time dateTime={check.recordedAt}>{t('historyDetails', { time: formatDateTime(check.recordedAt, locale),
                  actor: check.actorUsername ?? t('deletedActor'), method: t(`methods.${check.method}`) })}</time>
                {check.completedAt && <span className="muted">{t('codeUsed', { time: formatDateTime(check.completedAt, locale) })}</span>}
              </li>)}</ol>
            </details>}
          {data.eligibility === 'ELIGIBLE' && <div>
            <button ref={start} type="button" className="btn btn-primary" onClick={() => setChecking(true)}>{t('start')}</button>
          </div>}
        </>}
    </div>
    {checking && <AccountRecoveryDialog userId={userId} onClose={closeCheck} returnFocus={returnFocus} />}
  </section>;
}
