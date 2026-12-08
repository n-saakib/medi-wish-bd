'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { loadGuestPasswordEmailSetting, saveGuestPasswordEmailSetting } from '../lib/storeSettings';
import { Alert } from '../shell/Alert';

/**
 * `/admin/settings` (Ticket 32 plan D13; design `admin-settings.html`, guest-email card only): one card with the guest
 * order password email checkbox and **Save**, enabled only while the box differs from the saved value. The API decides
 * authorization; a refused read leaves only the Admin-only notice.
 */
export function StoreSettings() {
  const t = useTranslations('storeSettings');
  const tErrors = useTranslations('errors');
  const session = useSession();
  useSessionRedirect('staff');
  const staffSession = session.profile !== null && session.staff === true;
  const { authenticatedFetch } = session;
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [loadFailure, setLoadFailure] = useState<'accessDenied' | 'loadFailed' | null>(null);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<'saved' | ErrorMessageKey | null>(null);
  const flight = useRef(false);

  useEffect(() => {
    if (!staffSession) return undefined;
    let current = true;
    loadGuestPasswordEmailSetting({ authenticatedFetch }).then((setting) => {
      if (!current) return;
      setSaved(setting.enabled);
      setChecked(setting.enabled);
    }, (reason: unknown) => {
      if (current) setLoadFailure(reason instanceof ApiError && reason.code === 'ACCESS_DENIED' ? 'accessDenied' : 'loadFailed');
    });
    return () => { current = false; };
  }, [authenticatedFetch, staffSession, attempt]);

  if (!staffSession) return null;

  const save = () => {
    if (flight.current || saved === null || checked === saved) return;
    flight.current = true;
    setSaving(true);
    setStatus(null);
    saveGuestPasswordEmailSetting({ authenticatedFetch }, checked).then((setting) => {
      setSaved(setting.enabled);
      setChecked(setting.enabled);
      setStatus('saved');
    }, (reason: unknown) => setStatus(errorMessageKey(reason))).finally(() => {
      flight.current = false;
      setSaving(false);
    });
  };

  const retry = () => {
    setLoadFailure(null);
    setAttempt((value) => value + 1);
  };

  let body: ReactNode;
  if (loadFailure === 'accessDenied') body = <Alert tone="danger" focusOnShow>{t('accessDenied')}</Alert>;
  else if (loadFailure) {
    body = (
      <div className="stack-s">
        <Alert tone="danger" focusOnShow>{t('loadFailed')}</Alert>
        <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
      </div>
    );
  } else if (saved === null) body = <p className="muted" role="status">{t('loading')}</p>;
  else {
    body = (
      <section className="card" aria-labelledby="store-settings-guest-email">
        <div className="card-head"><h2 id="store-settings-guest-email">{t('guestPasswordEmail.title')}</h2></div>
        <div className="card-body stack-s">
          <div className="check">
            <input id="store-settings-guest-email-enabled" type="checkbox" checked={checked} disabled={saving}
              aria-describedby="store-settings-guest-email-help"
              onChange={(event) => {
                setChecked(event.target.checked);
                setStatus(null);
              }} />
            <div>
              <label htmlFor="store-settings-guest-email-enabled" className="strong">{t('guestPasswordEmail.label')}</label>
              <p id="store-settings-guest-email-help" className="small muted mb-0">{t('guestPasswordEmail.help')}</p>
            </div>
          </div>
          {status === 'saved' && <Alert tone="success">{t('saved')}</Alert>}
          {status !== null && status !== 'saved' && <Alert tone="danger">{tErrors(status)}</Alert>}
        </div>
        <div className="card-foot row store-settings-foot">
          <button type="button" className="btn btn-primary" disabled={saving || checked === saved}
            aria-busy={saving || undefined} onClick={save}>{t('save')}</button>
        </div>
      </section>
    );
  }

  return (
    <main className="container page narrow stack">
      <div className="page-head"><h1>{t('title')}</h1></div>
      {body}
    </main>
  );
}
