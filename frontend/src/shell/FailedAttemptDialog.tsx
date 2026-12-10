'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { javaStrip, noteMaxLength, noteProblem } from '../lib/noteText';
import { trapFocus } from './trapFocus';

/**
 * The failed-attempt note dialog (Ticket 41 OD2, OD3), shared by the delivery page's **Couldn't deliver** and the staff
 * **Record failed attempt**. The note is checked as the server checks it (`noteProblem`) and nothing is sent while it is
 * invalid; `send` receives the stripped note and answers `refused` for a `400`, which keeps the dialog open with the note
 * and an inline error. **Record failed attempt** is disabled while a request is in flight, so a double press sends one
 * request; Escape and **Back** send nothing. `onClose(true)` follows an outcome (the caller places focus), `onClose(false)`
 * a dismissal (the caller returns focus to the opener).
 */
export function FailedAttemptDialog({ title, hint, send, onClose }: {
  title: string; hint?: string; send: (note: string) => Promise<'refused' | 'sent'>; onClose: (decided: boolean) => void;
}) {
  const t = useTranslations('outcome.note');
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const flight = useRef(false);
  const finished = useRef(false);
  const [note, setNote] = useState('');
  const [invalid, setInvalid] = useState<'required' | 'tooLong' | 'control' | 'refused' | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  // Focus the note after a refusal, once the field is enabled again.
  useEffect(() => { if (invalid && !busy) field.current?.focus(); }, [invalid, busy]);

  /** Closes the modal first, so the caller can move focus into the page, and tells the caller once. */
  function finish(decided: boolean) {
    if (finished.current) return;
    finished.current = true;
    element.current?.close();
    onClose(decided);
  }
  /** Ignored while a request is in flight, so its answer is never dropped. */
  function close() {
    if (!flight.current) finish(false);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current) return;
    const problem = noteProblem(note);
    setInvalid(problem);
    if (problem) {
      field.current?.focus();
      return;
    }
    flight.current = true;
    setBusy(true);
    let answer: 'refused' | 'sent';
    try {
      answer = await send(javaStrip(note));
    } finally {
      flight.current = false;
      setBusy(false);
    }
    if (answer === 'refused') setInvalid('refused');
    else finish(true);
  }

  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`}
    aria-describedby={hint ? hintId : undefined} onKeyDown={trapFocus}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the request in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    <form className="stack" noValidate onSubmit={(event) => void submit(event)}>
      <h2 id={`${id}-title`}>{title}</h2>
      {hint && <p id={hintId} className="mb-0">{hint}</p>}
      <div className="field">
        <label htmlFor={`${id}-note`}>{t('label')}</label>
        <textarea ref={field} id={`${id}-note`} className="input review-reason" rows={4} maxLength={noteMaxLength}
          value={note} disabled={busy} aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? errorId : hint ? hintId : undefined}
          onChange={(event) => { setNote(event.target.value); setInvalid(null); }} />
        {invalid && <p id={errorId} role="alert" className="field-error mb-0">{t(`invalid.${invalid}`)}</p>}
      </div>
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('back')}</button>
        <button type="submit" className="btn btn-danger" disabled={busy}>{t('submit')}</button>
      </div>
    </form>
  </dialog>;
}
