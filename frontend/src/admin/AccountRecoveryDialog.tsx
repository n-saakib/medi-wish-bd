'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import {
  recordRecoveryCheck, recoveryMethods, recoveryOutcomes, type RecoveryCheck, type RecoveryMethod, type RecoveryOutcome,
} from '../lib/accountRecovery';
import { ApiError } from '../lib/api';
import { formatDateTime } from '../lib/dateTime';
import { Alert } from '../shell/Alert';
import { trapFocus } from '../shell/trapFocus';

type CheckError = 'passwordWrong' | 'tooManyAttempts' | 'refused' | 'conflict' | 'accessDenied' | 'saveFailed';
function checkError(reason: unknown): CheckError {
  switch (reason instanceof ApiError ? reason.code : undefined) {
    case 'CURRENT_PASSWORD_INVALID': return 'passwordWrong';
    case 'TOO_MANY_ATTEMPTS': return 'tooManyAttempts';
    case 'RECOVERY_REFUSED': return 'refused';
    case 'ID_CONFLICT': return 'conflict';
    case 'ACCESS_DENIED': return 'accessDenied';
    default: return 'saveFailed';
  }
}

type Props = {
  userId: string;
  /** `reload` is true once a check was recorded, so the card shows it. */
  onClose: (reload: boolean) => void;
  returnFocus: () => void;
};

/**
 * One recovery check: method, outcome and the Admin's own password, sent under one `commandId` per opening. The issued
 * code lives only in this dialog's state; every result view closes with Done (or Escape), which unmounts it.
 */
export function AccountRecoveryDialog({ userId, onClose, returnFocus }: Props) {
  const t = useTranslations('accountRecovery');
  const locale = useLocale() as Locale;
  const { authenticatedFetch } = useSession();
  const element = useRef<HTMLDialogElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const issuedHeading = useRef<HTMLHeadingElement>(null);
  const flight = useRef(false);
  // Set when a save may have reached the server without its answer arriving, so Cancel still reloads the card.
  const unknownOutcome = useRef(false);
  // Every retry in this opening resends the same id, so a lost answer is replayed instead of issuing a second code.
  const [commandId] = useState(() => crypto.randomUUID());
  const [method, setMethod] = useState<RecoveryMethod | null>(null);
  const [outcome, setOutcome] = useState<RecoveryOutcome | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<CheckError | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RecoveryCheck | null>(null);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); returnFocus(); };
  }, [returnFocus]);
  useEffect(() => { if (error === 'passwordWrong') passwordInput.current?.focus(); }, [error]);
  // An issued code puts focus on its heading, so a stray Enter or Space does not hit Done and discard it unseen.
  useEffect(() => { if (result) (issuedHeading.current ?? doneButton.current)?.focus(); }, [result]);

  /** Ignored while saving, so an issued code is never dropped unseen. */
  function close() { if (!flight.current) onClose(result !== null || unknownOutcome.current); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current || !method || !outcome || !password.trim()) return;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      setResult(await recordRecoveryCheck({ authenticatedFetch }, userId, { commandId, method, outcome, password }));
    } catch (reason) {
      setError(checkError(reason));
      if (!(reason instanceof ApiError) || reason.status === 0 || reason.status >= 500 || reason.code === 'INVALID_RESPONSE') unknownOutcome.current = true;
    } finally {
      flight.current = false;
      setBusy(false);
      setPassword('');
    }
  }

  const fieldError = error === 'passwordWrong';
  return <dialog ref={element} className="profile-dialog" aria-labelledby="account-recovery-dialog-title" onKeyDown={trapFocus}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the save in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    <div className="stack">
      <h2 id="account-recovery-dialog-title">{t('dialogTitle')}</h2>
      {result ? <>
        {result.recoveryCode && result.codeExpiresAt ? <>
          <h3 ref={issuedHeading} className="mb-0" tabIndex={-1}>{t('issuedHeading')}</h3>
          <div><div className="small muted">{t('username')}</div><p className="mb-0"><strong>{result.username}</strong></p></div>
          <div><div className="small muted">{t('code')}</div><div className="secret-value"><code>{result.recoveryCode}</code></div></div>
          <p className="small muted">{t('issuedText', { time: formatDateTime(result.codeExpiresAt, locale) })}</p>
        </> : <p id="account-recovery-result">{t(result.replayed && result.outcome === 'VERIFIED' ? 'replayed' : 'notVerified')}</p>}
        <div className="profile-actions">
          {/* Without a code, focus lands on Done, so it carries the result text as its description. */}
          <button ref={doneButton} type="button" className="btn btn-primary" onClick={close}
            aria-describedby={result.recoveryCode ? undefined : 'account-recovery-result'}>{t('done')}</button>
        </div>
      </> : <form className="stack" noValidate onSubmit={(event) => void submit(event)}>
        <p className="muted mb-0">{t('guidance')}</p>
        {error && !fieldError && <Alert tone="danger" focusOnShow>{t(`errors.${error}`)}</Alert>}
        <fieldset className="stack-s" disabled={busy}>
          <legend className="profile-label">{t('methodLegend')}</legend>
          {recoveryMethods.map((value) => <label key={value} className={`choice${method === value ? ' is-selected' : ''}`}>
            <input type="radio" name="account-recovery-method" value={value} checked={method === value}
              onChange={() => setMethod(value)} />
            <span>{t(`methods.${value}`)}</span>
          </label>)}
        </fieldset>
        <fieldset className="stack-s" disabled={busy}>
          <legend className="profile-label">{t('resultLegend')}</legend>
          {recoveryOutcomes.map((value) => <label key={value} className={`choice${outcome === value ? ' is-selected' : ''}`}>
            <input type="radio" name="account-recovery-outcome" value={value} checked={outcome === value}
              onChange={() => setOutcome(value)} />
            <span>{t(`outcomes.${value}`)}</span>
          </label>)}
        </fieldset>
        <div className="field">
          <label htmlFor="account-recovery-password">{t('password')}</label>
          <input ref={passwordInput} id="account-recovery-password" className="input" type="password" autoComplete="current-password"
            value={password} disabled={busy} aria-invalid={fieldError || undefined}
            aria-describedby={fieldError ? 'account-recovery-password-error' : undefined}
            onChange={(event) => { setPassword(event.target.value); if (fieldError) setError(null); }} />
          {fieldError && <p id="account-recovery-password-error" className="field-error mb-0" role="alert">{t('errors.passwordWrong')}</p>}
        </div>
        <div className="profile-actions">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !method || !outcome || !password.trim()}>
            {t(busy ? 'saving' : 'save')}
          </button>
        </div>
      </form>}
    </div>
  </dialog>;
}
