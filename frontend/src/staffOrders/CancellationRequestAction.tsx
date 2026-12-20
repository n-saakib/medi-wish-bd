'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { isUnknownOutcome } from '../lib/checkout';
import { formatDateTime } from '../lib/dateTime';
import { javaStrip, noteMaxLength, noteProblem } from '../lib/noteText';
import {
  addCoordinationNote, cancellationReasons, loadStaffOrderDetail, maxCoordinationNotes, recordCancellationRequest,
  type CancellationReason, type CancellationRequest, type StaffOrderDetail, type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { Icon } from '../shell/Icon';
import { trapFocus } from '../shell/trapFocus';

/** What a request or coordination note left to say on the detail page. */
export type RequestNotice = 'requestRecorded' | 'requestWentThrough' | 'noteAdded' | 'noteWentThrough' | 'stale';
/** A finished command: the detail to show, and a notice or a failure (whose **Try again** only reloads). */
export type RequestOutcome = { order?: StaffOrderDetailResult; notice?: RequestNotice; failure?: ErrorMessageKey };

type Kind = 'request' | 'note';
type Session = Parameters<typeof loadStaffOrderDetail>[0];
type Order = Pick<StaffOrderDetail, 'id' | 'version'>;
type Send = (reason: CancellationReason | null, note: string) => Promise<RequestOutcome | 'invalid'>;
type ActionProps = {
  order: Order;
  /** The signed-in username: a lost answer whose reload shows this user's command went through. */
  username: string;
  /** Called when a command is sent, so the page clears its last notice or failure. */
  onStart: () => void;
  /** Called once the command has finished; the dialog has closed by then. */
  onOutcome: (outcome: RequestOutcome) => void;
};

/**
 * Sends one request or coordination note (`command`). `200` shows the answer. A `409` (every refusal, D3) or an uncertain
 * failure reloads once: a reload showing this user's command (`wentThrough`) went through, an unchanged Order after an
 * uncertain failure keeps the failure, and anything else is stale. A `404` is not found; a `400` is answered inside the
 * dialog (`'invalid'`); other refusals keep the page and show the failure.
 */
async function settle(session: Session, order: Order, kind: Kind, command: () => Promise<StaffOrderDetail>,
  wentThrough: (request: CancellationRequest) => boolean): Promise<RequestOutcome | 'invalid'> {
  try {
    return { order: { kind: 'found', order: await command() }, notice: kind === 'request' ? 'requestRecorded' : 'noteAdded' };
  } catch (failure) {
    const stale = failure instanceof ApiError && failure.code === 'STALE_UPDATE';
    if (failure instanceof ApiError && failure.status === 404) return { order: { kind: 'notFound' } };
    if (failure instanceof ApiError && failure.status === 400) return 'invalid';
    if (!stale && !isUnknownOutcome(failure)) return { failure: errorMessageKey(failure) };
    try {
      const reloaded = await loadStaffOrderDetail(session, order.id);
      if (reloaded.kind === 'notFound') return { order: reloaded, ...(stale ? { notice: 'stale' } : {}) };
      const request = reloaded.order.cancellationRequest;
      if (request && wentThrough(request)) {
        return { order: reloaded, notice: kind === 'request' ? 'requestWentThrough' : 'noteWentThrough' };
      }
      if (!stale && reloaded.order.version === order.version) return { order: reloaded, failure: errorMessageKey(failure) };
      return { order: reloaded, notice: 'stale' };
    } catch (reloadFailure) {
      return { failure: errorMessageKey(stale ? reloadFailure : failure) };
    }
  }
}

/**
 * Ticket 43 §10.1: the secondary **Record cancellation request** header action of an Out or Failed staff Order detail and
 * its dialog (who asked, and the required note). The outcome goes to the parent, which shows the returned or reloaded
 * detail; a dismissal returns focus to the button.
 */
export function CancellationRequestAction({ order, username, onStart, onOutcome }: ActionProps) {
  const t = useTranslations('staffOrders.cancellationRequest');
  const { authenticatedFetch } = useSession();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => button.current?.focus(), []);

  const send: Send = async (reason, note) => {
    if (reason === null) return 'invalid';
    onStart();
    const session = { authenticatedFetch };
    return settle(session, order, 'request', () => recordCancellationRequest(session, order.id, order.version, reason, note),
      (request) => request.actor === username && request.reason === reason && request.note === note);
  };

  return <>
    <button ref={button} type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>{t('button')}</button>
    {open && <RequestDialog kind="request" returnFocus={returnFocus} send={send}
      onClose={(outcome) => { setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </>;
}

/**
 * Ticket 43 §10.1: the **Cancellation request** card of a staff Order detail: who asked, the request note, the
 * coordination notes (oldest first) and what to do next while the request is open (a warning), or the real outcome once
 * it is recorded. While open and under 20 notes it offers **Add coordination note**.
 */
export function CancellationRequestCard({ order, request, username, locked, onStart, onOutcome }: ActionProps & {
  order: Order & Pick<StaffOrderDetail, 'status'>;
  request: CancellationRequest;
  /** True while the page reloads: no command is offered, so a late reload cannot overwrite its answer. */
  locked: boolean;
}) {
  const t = useTranslations('staffOrders');
  const locale = useLocale() as Locale;
  const c = useTranslations('staffOrders.cancellationRequest');
  const { authenticatedFetch } = useSession();
  const id = useId();
  const [adding, setAdding] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => button.current?.focus(), []);
  const open = request.outcome === null;
  const by = (at: string, actor: string | null) => `${formatDateTime(at, locale)} · ${actor ?? t('formerStaff')}`;

  const send: Send = async (_reason, note) => {
    onStart();
    const session = { authenticatedFetch };
    return settle(session, order, 'note', () => addCoordinationNote(session, order.id, order.version, note),
      // Only notes added since this card was shown count, so an identical earlier note of this user never passes.
      (found) => found.notes.slice(request.notes.length)
        .some((entry) => entry.actor === username && entry.note === note));
  };

  return <>
  <section className={open ? 'alert alert-warn request-card' : 'card card-pad request-card'} aria-labelledby={`${id}-title`}>
    {open && <Icon name="alert" />}
    <div className="stack-s">
      <h2 id={`${id}-title`} className="mb-0">{c('cardTitle')}</h2>
      <p className="strong mb-0">{c(`reason.${request.reason}`)}</p>
      <p className="review-reason mb-0">{request.note}</p>
      <p className="small mb-0">{by(request.at, request.actor)}</p>
      {request.notes.length > 0 && <>
        <h3 className="small strong mb-0">{c('coordinationTitle')}</h3>
        <ul className="message-list">{request.notes.map((entry, index) => <li key={index}>
          <p className="small">{by(entry.at, entry.actor)}</p>
          <p className="review-reason">{entry.note}</p>
        </li>)}</ul>
      </>}
      <p className="mb-0">{request.outcome === null ? c(order.status === 'OUT_FOR_DELIVERY' ? 'open' : 'openFailed')
        : c(`outcome.${request.outcome}`)}</p>
      {open && !locked && request.notes.length < maxCoordinationNotes && <div>
        <button ref={button} type="button" className="btn btn-secondary btn-sm" onClick={() => setAdding(true)}>
          {c('addNote')}</button>
      </div>}
    </div>
  </section>
  {/* Outside the card: the dialog must not inherit the alert's font size or `p` rules. */}
  {adding && <RequestDialog kind="note" returnFocus={returnFocus} send={send}
    onClose={(outcome) => { setAdding(false); if (outcome) onOutcome(outcome); }} />}
  </>;
}

/**
 * The request dialog (who asked, and the required request note) or the coordination note dialog (the note only). The
 * note has no `maxLength`: the counter shows an overflow (e.g. 501/500) and the check refuses it, in UTF-16 code units
 * after Java's strip, as the server does; its error shows after the first blur and Save stays disabled until the form is
 * valid (as the revision dialog). Escape and **Back** send nothing and return focus to the opener.
 */
function RequestDialog({ kind, returnFocus, send, onClose }: {
  kind: Kind; returnFocus: () => void; send: Send; onClose: (outcome?: RequestOutcome) => void;
}) {
  const t = useTranslations('staffOrders.cancellationRequest');
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const flight = useRef(false);
  // Set when an outcome closes the dialog: the parent places focus, so the cleanup does not return it.
  const decided = useRef(false);
  const [reason, setReason] = useState<CancellationReason | null>(null);
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      if (!decided.current) returnFocus();
    };
  }, [returnFocus]);
  // Focus the note after a refusal, once the field is enabled again.
  useEffect(() => { if (refused && !busy) noteInput.current?.focus(); }, [refused, busy]);

  /** Ignored while a command is in flight, so its answer is never dropped. */
  function close() {
    if (!flight.current) onClose();
  }

  const noteError = noteProblem(note);
  const canSave = !busy && noteError === null && (kind === 'note' || reason !== null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current || !canSave) return;
    flight.current = true;
    setRefused(false);
    setBusy(true);
    let outcome: RequestOutcome | 'invalid';
    try {
      outcome = await send(reason, javaStrip(note));
    } finally {
      flight.current = false;
      setBusy(false);
    }
    if (outcome === 'invalid') {
      setRefused(true);
      return;
    }
    decided.current = true;
    onClose(outcome);
  }

  const units = javaStrip(note).length;
  const noteErrorId = `${id}-note-error`;
  const request = kind === 'request';
  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`}
    aria-describedby={request ? `${id}-body` : undefined} onKeyDown={trapFocus}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the command in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    <form className="stack" noValidate onSubmit={(event) => void submit(event)}>
      <h2 id={`${id}-title`}>{request ? t('title') : t('noteTitle')}</h2>
      {request && <p id={`${id}-body`} className="mb-0">{t('intro')}</p>}
      {request && <fieldset className="stack-s" disabled={busy}>
        <legend className="profile-label">{t('reasonLegend')}</legend>
        {cancellationReasons.map((value) => <label key={value} className={`choice${reason === value ? ' is-selected' : ''}`}>
          <input type="radio" name={`${id}-reason`} value={value} required checked={reason === value}
            onChange={() => { setReason(value); setRefused(false); }} />
          <span>{t(`reason.${value}`)}</span>
        </label>)}
      </fieldset>}
      <div className="field">
        <label htmlFor={`${id}-note`}>{request ? t('noteLabel') : t('coordinationNoteLabel')}</label>
        <textarea ref={noteInput} id={`${id}-note`} className="input review-reason" rows={4} value={note} disabled={busy}
          placeholder={request ? t('notePlaceholder') : t('coordinationNotePlaceholder')}
          aria-invalid={touched && noteError ? true : undefined}
          aria-describedby={[touched && noteError ? noteErrorId : '', `${id}-count`].filter(Boolean).join(' ')}
          onBlur={() => setTouched(true)} onChange={(event) => { setNote(event.target.value); setRefused(false); }} />
        <p id={`${id}-count`} className={units > noteMaxLength ? 'hint mb-0 field-error' : 'hint mb-0'}>
          {t('noteCount', { count: units })}</p>
        {touched && noteError && <p id={noteErrorId} role="alert" className="field-error mb-0">
          {t(`noteInvalid.${noteError}`)}</p>}
      </div>
      {refused && <p role="alert" className="field-error mb-0">{t(request ? 'checkInput' : 'noteCheckInput')}</p>}
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('back')}</button>
        <button type="submit" className="btn btn-primary" disabled={!canSave} aria-busy={busy || undefined}>
          {request ? t('save') : t('saveNote')}</button>
      </div>
    </form>
  </dialog>;
}
