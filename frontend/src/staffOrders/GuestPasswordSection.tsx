'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import {
  regenerateGuestPassword, type RegenerationMethod, type RegenerationOutcome,
} from '../lib/staffOrders';
import { Alert } from '../shell/Alert';
import { trapFocus } from '../shell/trapFocus';

const methods: RegenerationMethod[] = ['PRODUCTS', 'ADDRESS', 'CALLBACK', 'OTHER'];
const outcomes: RegenerationOutcome[] = ['VERIFIED', 'NOT_VERIFIED'];
const maxNote = 500;

/** How the dialog closed: `none` changed nothing, `reload` may have changed the Order, `stale` found it changed. */
export type GuestPasswordChange = 'none' | 'reload' | 'stale';

type Props = {
  orderId: string;
  trackingNumber: string;
  /** The guest Order's current credential version, the command's expected version. */
  credentialVersion: number;
  /** Called once the dialog has closed; the detail reloads only then, so it never unmounts a shown password. */
  onClosed: (change: GuestPasswordChange) => void;
};

/**
 * Ticket 45: the **Guest password** section of a guest Order's staff detail. Staff record how they verified the caller
 * and regenerate the password once; the dialog shows it once and keeps it only in its own state.
 */
export function GuestPasswordSection({ orderId, trackingNumber, credentialVersion, onClosed }: Props) {
  const t = useTranslations('staffGuestPassword');
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => button.current?.focus(), []);
  return <section className="card card-pad stack-s" aria-labelledby="guest-password-heading">
    <h2 id="guest-password-heading" className="mb-0">{t('heading')}</h2>
    <p className="muted mb-0">{t('sectionText')}</p>
    <div>
      <button ref={button} type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
        {t('regenerate')}</button>
    </div>
    {open && <GuestPasswordDialog orderId={orderId} trackingNumber={trackingNumber}
      credentialVersion={credentialVersion} returnFocus={returnFocus}
      onClose={(change) => { setOpen(false); onClosed(change); }} />}
  </section>;
}

/** Whether `reason` may hide a committed command: no answer, an unreadable answer or a server failure. */
function uncertain(reason: unknown): boolean {
  return !(reason instanceof ApiError) || reason.status === 0 || reason.code === 'INVALID_RESPONSE' || reason.status >= 500;
}

type Answer = { kind: 'secret'; password: string } | { kind: 'notVerified' } | { kind: 'replayed' };
type Invalid = { methods?: boolean; note?: boolean; outcome?: boolean };
type Failure = { kind: 'uncertain' } | { kind: 'refused'; key: ErrorMessageKey };

function GuestPasswordDialog({ orderId, trackingNumber, credentialVersion, returnFocus, onClose }: {
  orderId: string; trackingNumber: string; credentialVersion: number; returnFocus: () => void;
  onClose: (change: GuestPasswordChange) => void;
}) {
  const t = useTranslations('staffGuestPassword');
  const errors = useTranslations('errors');
  const { authenticatedFetch } = useSession();
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const firstMethod = useRef<HTMLInputElement>(null);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const firstOutcome = useRef<HTMLInputElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const flight = useRef(false);
  // Set once a command may have reached the server, so closing reloads the detail.
  const sent = useRef(false);
  // Every retry in this opening resends the same id, so a lost answer replays instead of regenerating twice.
  const [commandId] = useState(() => crypto.randomUUID());
  const [chosen, setChosen] = useState<RegenerationMethod[]>([]);
  const [note, setNote] = useState('');
  const [outcome, setOutcome] = useState<RegenerationOutcome | null>(null);
  const [invalid, setInvalid] = useState<Invalid>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [copied, setCopied] = useState(false);
  // After an uncertain failure the retry must resend the same body, or the server answers ID_CONFLICT for the reused id.
  const locked = busy || failure?.kind === 'uncertain';

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); returnFocus(); };
  }, [returnFocus]);
  // A result puts focus on its heading, so a stray Enter or Space does not hit Done and discard the password unseen.
  useEffect(() => { if (answer) resultHeading.current?.focus(); }, [answer]);

  /** Ignored while a command is in flight, so a late answer is never dropped. */
  function close() {
    if (!flight.current) onClose(sent.current ? 'reload' : 'none');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current) return;
    const text = note.trim();
    const found: Invalid = { methods: chosen.length === 0, note: text === '', outcome: outcome === null };
    setInvalid(found);
    if (found.methods || found.note || !outcome) {
      (found.methods ? firstMethod : found.note ? noteInput : firstOutcome).current?.focus();
      return;
    }
    flight.current = true;
    sent.current = true;
    setBusy(true);
    setFailure(null);
    let change: GuestPasswordChange | null = null;
    try {
      const result = await regenerateGuestPassword({ authenticatedFetch }, orderId, {
        commandId, credentialVersion, methods: methods.filter((value) => chosen.includes(value)), outcome, note: text,
      });
      setAnswer(result.password !== null ? { kind: 'secret', password: result.password }
        : result.outcome === 'VERIFIED' ? { kind: 'replayed' } : { kind: 'notVerified' });
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) change = 'stale';
      else if (reason instanceof ApiError && reason.status === 404) change = 'reload';
      else if (uncertain(reason)) setFailure({ kind: 'uncertain' });
      else {
        setFailure({ kind: 'refused', key: errorMessageKey(reason) });
      }
    } finally {
      flight.current = false;
      setBusy(false);
    }
    if (change) onClose(change);
  }

  function copy(password: string) {
    navigator.clipboard?.writeText(password).then(() => setCopied(true), () => setCopied(false));
  }

  const describe = (field: keyof Invalid, ...more: string[]) =>
    [invalid[field] ? `${id}-${field}-error` : '', ...more].filter(Boolean).join(' ') || undefined;
  const fieldError = (field: keyof Invalid) => invalid[field]
    && <p id={`${id}-${field}-error`} className="field-error mb-0">{t(`validation.${field}`)}</p>;

  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`} onKeyDown={trapFocus}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the command in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    <div className="stack">
      <h2 id={`${id}-title`}>{t('dialogTitle', { trackingNumber })}</h2>
      {answer ? <>
        {answer.kind === 'secret' ? <>
          <h3 ref={resultHeading} className="mb-0" tabIndex={-1}>{t('secretHeading')}</h3>
          <div className="secret-value"><code translate="no">{answer.password}</code></div>
          <p className="small muted mb-0" aria-live="polite">{t('shownOnce')}</p>
          <div className="row">
            <button type="button" className="btn btn-secondary" onClick={() => copy(answer.password)}>{t('copy')}</button>
            <span role="status" className="small">{copied ? t('copied') : ''}</span>
          </div>
        </> : <>
          <h3 ref={resultHeading} className="mb-0" tabIndex={-1}>{t('resultHeading')}</h3>
          <p className="mb-0" role="status">{t(answer.kind)}</p>
        </>}
        <div className="profile-actions">
          <button type="button" className="btn btn-primary" onClick={close}>{t('done')}</button>
        </div>
      </> : <form className="stack" noValidate onSubmit={(event) => void submit(event)}>
        {failure && <Alert tone="danger" focusOnShow>
          {failure.kind === 'uncertain' ? t('uncertain') : errors(failure.key)}</Alert>}
        <fieldset className="stack-s" disabled={locked} aria-invalid={invalid.methods || undefined}
          aria-describedby={describe('methods')}>
          <legend className="profile-label">{t('methodsLegend')}</legend>
          {methods.map((value, index) => <label key={value} className={`choice${chosen.includes(value) ? ' is-selected' : ''}`}>
            <input ref={index === 0 ? firstMethod : undefined} type="checkbox" value={value}
              checked={chosen.includes(value)} onChange={(event) => {
                const checked = event.target.checked;
                setChosen((current) => checked ? [...current, value] : current.filter((item) => item !== value));
                setInvalid((current) => ({ ...current, methods: false }));
              }} />
            <span>{t(`methods.${value}`)}</span>
          </label>)}
          {fieldError('methods')}
        </fieldset>
        <div className="field">
          <label htmlFor={`${id}-note`}>{t('noteLabel')}</label>
          <textarea ref={noteInput} id={`${id}-note`} className="input" rows={3} maxLength={maxNote} value={note}
            disabled={locked} aria-invalid={invalid.note || undefined} aria-describedby={describe('note', `${id}-note-hint`)}
            onChange={(event) => { setNote(event.target.value); setInvalid((current) => ({ ...current, note: false })); }} />
          <p id={`${id}-note-hint`} className="hint mb-0">{t('noteHint')}</p>
          {fieldError('note')}
        </div>
        <fieldset className="stack-s" disabled={locked} aria-invalid={invalid.outcome || undefined}
          aria-describedby={describe('outcome')}>
          <legend className="profile-label">{t('outcomeLegend')}</legend>
          {outcomes.map((value, index) => <label key={value} className={`choice${outcome === value ? ' is-selected' : ''}`}>
            <input ref={index === 0 ? firstOutcome : undefined} type="radio" name={`${id}-outcome`} value={value}
              checked={outcome === value}
              onChange={() => { setOutcome(value); setInvalid((current) => ({ ...current, outcome: false })); }} />
            <span>{t(`outcomes.${value}`)}</span>
          </label>)}
          {fieldError('outcome')}
        </fieldset>
        <div className="profile-actions">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{t('record')}</button>
        </div>
      </form>}
    </div>
  </dialog>;
}
