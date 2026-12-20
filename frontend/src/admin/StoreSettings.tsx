'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatDateTime } from '../lib/dateTime';
import {
  cancellationCutoffs, defaultCancellationCutoff, loadCancellationCutoff, loadGuestPasswordEmailSetting,
  saveCancellationCutoff, saveGuestPasswordEmailSetting, type CancellationCutoff, type CancellationCutoffSetting,
} from '../lib/storeSettings';
import { Alert } from '../shell/Alert';

/**
 * `/admin/settings` (Ticket 32 plan D13, Ticket 38 plan §10.1; design `admin-settings.html`): the **Self-service
 * cancellation cutoff** card (the saved cutoff as a **Current** chip, three radios, **Save cutoff**, enabled only while the
 * choice differs from the saved value) with its closed **Change history**, then the guest order password email card with its checkbox and
 * **Save**. The two settings load and save independently, so one failing never hides the other. The API decides
 * authorization; a refused read of either leaves only the Admin-only notice.
 */
export function StoreSettings() {
  const t = useTranslations('storeSettings');
  const locale = useLocale() as Locale;
  const tErrors = useTranslations('errors');
  const tStaff = useTranslations('staffOrders');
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
  const [cutoffAttempt, setCutoffAttempt] = useState(0);
  const [cutoffSetting, setCutoffSetting] = useState<CancellationCutoffSetting | null>(null);
  const [cutoffFailure, setCutoffFailure] = useState<'accessDenied' | 'loadFailed' | null>(null);
  const [choice, setChoice] = useState<CancellationCutoff>(defaultCancellationCutoff);
  const [cutoffSaving, setCutoffSaving] = useState(false);
  const [cutoffStatus, setCutoffStatus] = useState<'saved' | ErrorMessageKey | null>(null);
  const cutoffFlight = useRef(false);

  useEffect(() => {
    if (!staffSession) return undefined;
    let current = true;
    loadCancellationCutoff({ authenticatedFetch }).then((setting) => {
      if (!current) return;
      setCutoffSetting(setting);
      setChoice(setting.cutoff);
    }, (reason: unknown) => {
      if (current) setCutoffFailure(reason instanceof ApiError && reason.code === 'ACCESS_DENIED' ? 'accessDenied' : 'loadFailed');
    });
    return () => { current = false; };
  }, [authenticatedFetch, staffSession, cutoffAttempt]);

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

  const saveCutoff = () => {
    if (cutoffFlight.current || cutoffSetting === null || choice === cutoffSetting.cutoff) return;
    cutoffFlight.current = true;
    setCutoffSaving(true);
    setCutoffStatus(null);
    saveCancellationCutoff({ authenticatedFetch }, choice).then((setting) => {
      setCutoffSetting(setting);
      setChoice(setting.cutoff);
      setCutoffStatus('saved');
    }, (reason: unknown) => setCutoffStatus(errorMessageKey(reason))).finally(() => {
      cutoffFlight.current = false;
      setCutoffSaving(false);
    });
  };

  const retry = () => {
    setLoadFailure(null);
    setAttempt((value) => value + 1);
  };
  const retryCutoff = () => {
    setCutoffFailure(null);
    setCutoffAttempt((value) => value + 1);
  };

  /** A card's loading or failed read, which shows no card (so its own save never shows). */
  const unloaded = (failure: 'accessDenied' | 'loadFailed' | null, again: () => void): ReactNode => failure
    ? <div className="stack-s">
      <Alert tone="danger" focusOnShow>{t('loadFailed')}</Alert>
      <button type="button" className="btn btn-secondary" onClick={again}>{t('retry')}</button>
    </div>
    : <p className="muted" role="status">{t('loading')}</p>;

  const cutoffCard: ReactNode = cutoffSetting === null ? unloaded(cutoffFailure, retryCutoff) : (
    <>
      <section className="card" aria-labelledby="store-settings-cutoff">
        <div className="card-head row">
          <h2 id="store-settings-cutoff">{t('cutoff.title')}</h2>
          <span className="chip chip-brand">{t('cutoff.current', { label: t(`cutoff.option.${cutoffSetting.cutoff}`) })}</span>
        </div>
        <div className="card-body stack-s">
          <p className="small muted mb-0">{t.rich('cutoff.help', { strong: (chunks) => <strong>{chunks}</strong> })}</p>
          <fieldset className="grid-3 settings-cutoff">
            <legend className="sr-only">{t('cutoff.title')}</legend>
            {cancellationCutoffs.map((value) => (
              <label key={value} className={choice === value ? 'choice is-selected' : 'choice'}>
                <input type="radio" name="cancellation-cutoff" value={value} checked={choice === value}
                  disabled={cutoffSaving}
                  onChange={() => { setChoice(value); setCutoffStatus(null); }} />
                <span className="choice-text">
                  <span className="strong">{t(`cutoff.option.${value}`)}</span>
                  {value === defaultCancellationCutoff && <> <span className="chip">{t('cutoff.default')}</span></>}
                  <span className="hint choice-hint">{t(`cutoff.optionHint.${value}`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="small muted mb-0">{t('cutoff.hint')}</p>
          {cutoffStatus === 'saved' && <Alert tone="success">{t('cutoff.saved')}</Alert>}
          {cutoffStatus !== null && cutoffStatus !== 'saved' && <Alert tone="danger">{tErrors(cutoffStatus)}</Alert>}
        </div>
        <div className="card-foot row store-settings-foot">
          <button type="button" className="btn btn-primary" disabled={cutoffSaving || choice === cutoffSetting.cutoff}
            aria-busy={cutoffSaving || undefined} onClick={saveCutoff}>{t('cutoff.save')}</button>
        </div>
      </section>
      <details className="card card-pad order-more">
        <summary className="strong">{t('cutoff.history')}</summary>
        {cutoffSetting.changes.length === 0 ? <p className="muted mb-0 mt-8">{t('cutoff.noChanges')}</p> : (
          <div className="table-wrap mt-8">
            <table className="table">
              <caption className="sr-only">{t('cutoff.history')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('cutoff.colWhen')}</th><th scope="col">{t('cutoff.colOld')}</th>
                  <th scope="col">{t('cutoff.colNew')}</th><th scope="col">{t('cutoff.colAdmin')}</th>
                </tr>
              </thead>
              <tbody>
                {cutoffSetting.changes.map((change) => (
                  <tr key={`${change.at}-${change.newCutoff}`}>
                    <td>{formatDateTime(change.at, locale)}</td>
                    <td>{t(`cutoff.option.${change.oldCutoff}`)}</td>
                    <td>{t(`cutoff.option.${change.newCutoff}`)}</td>
                    <td>{change.actor ?? tStaff('formerStaff')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </>
  );

  const guestCard: ReactNode = saved === null ? unloaded(loadFailure, retry) : (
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

  return (
    <main className="container page narrow stack">
      <div className="page-head"><h1>{t('title')}</h1></div>
      {loadFailure === 'accessDenied' || cutoffFailure === 'accessDenied'
        ? <Alert tone="danger" focusOnShow>{t('accessDenied')}</Alert> : <>{cutoffCard}{guestCard}</>}
    </main>
  );
}
