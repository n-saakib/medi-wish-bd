'use client';

import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { reloadAccountCart } from '../cart/accountCartStore';
import { loadClosure, requestClosure, type ClosureView } from '../lib/accountClosure';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { Alert } from '../shell/Alert';

const passwordMaxLength = 128;

/** A session boundary discards the previous User's form state and outstanding UI callbacks. */
export function AccountClosure() {
  const session = useSession();
  const t = useTranslations('closure');
  useSessionRedirect('account');
  if (!session.profile || session.signingOut) {
    return session.restoring ? <p role="status" className="muted">{t('loading')}</p> : null;
  }
  return <ClosureRequest key={session.generation} />;
}

/**
 * Asks for the current password and requests closure. A closing account shows only the warning with the open-item
 * count, whether it is read on load, answered by the request or found out through a stale form's `409`.
 */
function ClosureRequest() {
  const t = useTranslations('closure');
  const tErrors = useTranslations('errors');
  const { authenticatedFetch, signOut } = useSession();
  const [view, setView] = useState<ClosureView | null>(null);
  const [loadError, setLoadError] = useState<ErrorMessageKey | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const sending = useRef(false);

  // Every view the page receives goes through here: a completed closure ends the session and is never shown.
  const receive = useCallback((received: ClosureView): ClosureView | null => {
    if (received.state !== 'CLOSED') return received;
    void signOut({ notice: 'accountClosed' });
    return null;
  }, [signOut]);

  const load = useCallback(() => {
    loadClosure({ authenticatedFetch }).then(
      (loaded) => { if (active.current) { const shown = receive(loaded); if (shown) setView(shown); } },
      (reason) => { if (active.current) setLoadError(errorMessageKey(reason)); },
    );
  }, [authenticatedFetch, receive]);

  useEffect(() => {
    active.current = true;
    load();
    return () => { active.current = false; };
  }, [load]);

  function retry() {
    setLoadError(null);
    load();
  }

  function showClosing(received: ClosureView) {
    const closing = receive(received);
    if (!closing) return;
    setView(closing);
    setPassword('');
    reloadAccountCart();
  }

  function showFailure(reason: unknown) {
    setFieldError(reason instanceof ApiError && reason.code === 'CURRENT_PASSWORD_INVALID'
      ? t('passwordInvalid') : tErrors(errorMessageKey(reason)));
    input.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    if (password.trim() === '') {
      setFieldError(t('passwordRequired'));
      input.current?.focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    setFieldError(null);
    try {
      const requested = await requestClosure({ authenticatedFetch }, password);
      if (active.current) showClosing(requested);
    } catch (reason) {
      if (!active.current) return;
      if (reason instanceof ApiError && reason.code === 'ACCOUNT_CLOSING') {
        // A stale form: the account is already closing, so read the request and show it without an error.
        try {
          const closing = await loadClosure({ authenticatedFetch });
          if (active.current) showClosing(closing);
        } catch (again) {
          if (active.current) showFailure(again);
        }
      } else showFailure(reason);
    } finally {
      sending.current = false;
      if (active.current) setBusy(false);
    }
  }

  return (
    <section className="card card-pad stack profile-card" aria-labelledby="closure-title">
      <h1 id="closure-title">{t('title')}</h1>
      {loadError && <>
        <Alert tone="danger">{tErrors(loadError)}</Alert>
        {loadError !== 'accessDenied' && <div><button className="btn btn-secondary" type="button" onClick={retry}>{t('retry')}</button></div>}
      </>}
      {!view && !loadError && <p role="status" className="muted">{t('loading')}</p>}
      {view?.state === 'CLOSURE_REQUESTED' &&
        <Alert tone="warn" icon="clock" focusOnShow>
          {t('requested', { count: view.openItems })}
          {view.openItems > 0 && <> <Link className="closure-open-link" href="/account/orders">{t('viewOpen')}</Link></>}
        </Alert>}
      {view?.state === 'ACTIVE' && <>
        <ul className="stack-s closure-points">
          <li>{t('noNewOrders')}</li>
          <li>{t('openWork', { count: view.openItems })}</li>
          <li>{t('deletion', { count: view.openItems })}</li>
        </ul>
        <form className="stack" method="post" onSubmit={(event) => void submit(event)} noValidate>
          <div className="field">
            <label htmlFor="closure-password">{t('password')}</label>
            <input ref={input} className="input" id="closure-password" type="password" autoComplete="current-password"
              maxLength={passwordMaxLength} value={password} readOnly={busy} aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? 'closure-password-error' : undefined}
              onChange={(event) => { setPassword(event.target.value); setFieldError(null); }} />
            {fieldError && <span id="closure-password-error" role="alert" className="profile-field-error">{fieldError}</span>}
          </div>
          <div><button className="btn btn-danger" type="submit" disabled={busy}>{busy ? t('submitting') : t('submit')}</button></div>
        </form>
      </>}
    </section>
  );
}
