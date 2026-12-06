'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { completeAccountRecovery, normalizeRecoveryCode } from '../lib/accountRecovery';
import { ApiError, errorMessageKey } from '../lib/api';
import { Alert } from '../shell/Alert';
import { useSessionRedirect } from './sessionRedirect';

const emptyFields = { username: '', code: '', password: '' };
type Field = keyof typeof emptyFields;
const passwordMax = 30;

/**
 * Public completion of a support-assisted recovery: username, the code support read out and a new password. Success
 * replaces the form, so no typed value stays on the page; the visitor then signs in again.
 */
export function AccountRecoveryForm() {
  const t = useTranslations('recoverAccess');
  const tErrors = useTranslations('errors');
  useSessionRedirect('guest');
  const [fields, setFields] = useState(emptyFields);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const flight = useRef(false);
  // The first refused field is focused once its message is linked to it.
  const focusField = useRef<Field | null>(null);

  useEffect(() => {
    if (!focusField.current) return;
    document.getElementById(`recover-access-${focusField.current}`)?.focus();
    focusField.current = null;
  }, [fieldErrors]);

  function update(field: Field, value: string) {
    // A longer password is cleared with a warning rather than cut, so a pasted or generated one is never changed silently.
    const tooLong = field === 'password' && value.length > passwordMax;
    setFields((current) => ({ ...current, [field]: tooLong ? '' : value }));
    setFieldErrors((current) => ({ ...current, [field]: tooLong ? t('passwordTooLong') : undefined }));
    setError(null);
  }

  function refuse(found: Partial<Record<Field, string>>) {
    setFieldErrors(found);
    focusField.current = (Object.keys(found) as Field[])[0] ?? null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current) return;
    const username = fields.username.trim();
    const recoveryCode = normalizeRecoveryCode(fields.code);
    const newPassword = fields.password;
    setError(null);
    const found: Partial<Record<Field, string>> = {};
    if (!username) found.username = t('usernameRequired');
    if (!recoveryCode) found.code = t('codeFormat');
    if (!newPassword.trim() || newPassword.length < 6 || newPassword.length > passwordMax) found.password = t('passwordInvalid');
    refuse(found);
    if (!recoveryCode || Object.keys(found).length > 0) return;
    flight.current = true;
    setBusy(true);
    try {
      await completeAccountRecovery({ username, recoveryCode, newPassword });
      setFields(emptyFields);
      setDone(true);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'RECOVERY_CODE_INVALID') {
        setFields((current) => ({ ...current, code: '' }));
        refuse({ code: t('codeInvalid') });
      } else {
        setError(tErrors(errorMessageKey(reason)));
      }
    } finally {
      flight.current = false;
      setBusy(false);
      setFields((current) => ({ ...current, password: '' }));
    }
  }

  function described(field: Field, hint?: string): string | undefined {
    return fieldErrors[field] ? `recover-access-${field}-error` : hint;
  }
  function errorText(field: Field) {
    // These messages appear while focus may already be in the field, so a focus move would announce nothing.
    const alert = fieldErrors[field] === t('codeInvalid') || fieldErrors[field] === t('passwordTooLong') ? 'alert' : undefined;
    return fieldErrors[field] && <span id={`recover-access-${field}-error`} className="field-error" role={alert}>{fieldErrors[field]}</span>;
  }

  if (done) {
    return <>
      <h1>{t('title')}</h1>
      <Alert tone="success" focusOnShow>{t('success')}</Alert>
      <p>{t('successText')}</p>
      <Link className="btn btn-primary btn-block" href="/sign-in">{t('signIn')}</Link>
    </>;
  }
  return <>
    <h1>{t('title')}</h1>
    <p className="muted">{t('intro')}</p>
    {error && <Alert tone="danger" focusOnShow>{error}</Alert>}
    {/* POST keeps the code and password out of the URL if the form is submitted before hydration. */}
    <form className="stack mt-16" method="post" onSubmit={(event) => void submit(event)} noValidate>
      <div className="field">
        <label htmlFor="recover-access-username">{t('username')}</label>
        <input className="input" id="recover-access-username" name="username" autoComplete="username" required
          value={fields.username} aria-invalid={fieldErrors.username ? true : undefined} aria-describedby={described('username')}
          onChange={(event) => update('username', event.target.value)} />
        {errorText('username')}
      </div>
      <div className="field">
        <label htmlFor="recover-access-code">{t('code')}</label>
        <input className="input" id="recover-access-code" name="recoveryCode" autoComplete="off" spellCheck={false} required
          placeholder={t('codePlaceholder')} value={fields.code}
          aria-invalid={fieldErrors.code ? true : undefined} aria-describedby={described('code')}
          onChange={(event) => update('code', event.target.value)} />
        {errorText('code')}
      </div>
      <div className="field">
        <label htmlFor="recover-access-password">{t('newPassword')}</label>
        <input className="input" id="recover-access-password" name="newPassword" type="password" autoComplete="new-password"
          required minLength={6} value={fields.password}
          aria-invalid={fieldErrors.password ? true : undefined} aria-describedby={described('password', 'recover-access-password-hint')}
          onChange={(event) => update('password', event.target.value)} />
        {/* The error repeats the hint's rule, so it replaces the hint while shown. */}
        {errorText('password') || <span className="hint" id="recover-access-password-hint">{t('passwordHint')}</span>}
      </div>
      <button className="btn btn-primary btn-block" type="submit" disabled={busy}>{busy ? t('submitting') : t('submit')}</button>
    </form>
  </>;
}
