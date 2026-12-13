'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { isUnknownOutcome } from '../lib/checkout';
import { javaStrip, noteMaxLength, noteProblem } from '../lib/noteText';
import {
  cancelStaffOrder, loadStaffOrderDetail, type StaffOrderDetail, type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { trapFocus } from '../shell/trapFocus';

/** What a cancel left to say on the detail page. */
export type CancelNotice = 'cancelled' | 'stale' | 'cancelWentThrough';
/** A finished cancel: the detail to show, and a notice or a failure (whose **Try again** only reloads). */
export type CancelOutcome = { order?: StaffOrderDetailResult; notice?: CancelNotice; failure?: ErrorMessageKey };

type Props = {
  order: Pick<StaffOrderDetail, 'id' | 'version'>;
  /** The signed-in username: a lost answer whose reload shows this user's cancellation went through. */
  username: string;
  /** Called when the cancel is sent, so the page clears its last notice or failure. */
  onStart: () => void;
  /** Called once the cancel has finished; the dialog has closed by then. */
  onOutcome: (outcome: CancelOutcome) => void;
};

/**
 * Ticket 38 §10.3: the secondary **Cancel order** header action of a staff Order detail and its dialog, which asks for
 * the required reason that stays in staff history. The outcome goes to the parent, which shows the returned or reloaded
 * detail; a dismissal returns focus to the button.
 */
export function CancelOrderAction({ order, username, onStart, onOutcome }: Props) {
  const t = useTranslations('staffOrders');
  const { authenticatedFetch } = useSession();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => button.current?.focus(), []);

  /**
   * Sends one cancel. `200` shows the answer. A `409` (every refusal, D5) or an uncertain failure reloads once: this
   * user's own cancellation as the last History entry went through, an unchanged Order after an uncertain failure
   * keeps the failure, and anything else is stale. Only a staff cancellation carries a note, so this user's own Ticket 37
   * rejection (a noteless `CANCELLED`) is stale, not a cancellation that went through. A `404` is not found; a `400` is
   * answered inside the dialog (`'invalid'`); other refusals keep the page and show the failure.
   */
  async function send(reason: string): Promise<CancelOutcome | 'invalid'> {
    onStart();
    try {
      const answered = await cancelStaffOrder({ authenticatedFetch }, order.id, order.version, reason);
      return { order: { kind: 'found', order: answered }, notice: 'cancelled' };
    } catch (failure) {
      const stale = failure instanceof ApiError && failure.code === 'STALE_UPDATE';
      if (failure instanceof ApiError && failure.status === 404) return { order: { kind: 'notFound' } };
      if (failure instanceof ApiError && failure.status === 400) return 'invalid';
      if (!stale && !isUnknownOutcome(failure)) return { failure: errorMessageKey(failure) };
      try {
        const reloaded = await loadStaffOrderDetail({ authenticatedFetch }, order.id);
        if (reloaded.kind === 'notFound') return { order: reloaded, ...(stale ? { notice: 'stale' } : {}) };
        const last = reloaded.order.history.at(-1);
        if (last?.status === 'CANCELLED' && !last.byCustomer && last.note !== null && last.actor === username) {
          return { order: reloaded, notice: 'cancelWentThrough' };
        }
        if (!stale && reloaded.order.version === order.version) return { order: reloaded, failure: errorMessageKey(failure) };
        return { order: reloaded, notice: 'stale' };
      } catch (reloadFailure) {
        return { failure: errorMessageKey(stale ? reloadFailure : failure) };
      }
    }
  }

  return <>
    <button ref={button} type="button" className="btn btn-danger-outline" onClick={() => setOpen(true)}>
      {t('cancelOrder.action')}</button>
    {open && <CancelDialog returnFocus={returnFocus} send={send}
      onClose={(outcome) => { setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </>;
}

/**
 * The cancel dialog with its required reason. The reason has no `maxLength`: the counter shows an overflow (e.g.
 * 501/500) and the check refuses it, in UTF-16 code units after Java's strip, as the server does (D10).
 */
function CancelDialog({ returnFocus, send, onClose }: {
  returnFocus: () => void; send: (reason: string) => Promise<CancelOutcome | 'invalid'>;
  onClose: (outcome?: CancelOutcome) => void;
}) {
  const t = useTranslations('staffOrders.cancelOrder');
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const flight = useRef(false);
  // Set when an outcome closes the dialog: the parent places focus, so the cleanup does not return it.
  const decided = useRef(false);
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState<'required' | 'tooLong' | 'control' | 'refused' | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      if (!decided.current) returnFocus();
    };
  }, [returnFocus]);
  // Focus the reason after a refusal, once the field is enabled again.
  useEffect(() => { if (invalid && !busy) reasonInput.current?.focus(); }, [invalid, busy]);

  /** Ignored while a command is in flight, so its answer is never dropped. */
  function close() {
    if (!flight.current) onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current) return;
    const problem = noteProblem(reason);
    setInvalid(problem);
    if (problem) {
      reasonInput.current?.focus();
      return;
    }
    flight.current = true;
    setBusy(true);
    let outcome: CancelOutcome | 'invalid';
    try {
      outcome = await send(javaStrip(reason));
    } finally {
      flight.current = false;
      setBusy(false);
    }
    if (outcome === 'invalid') {
      setInvalid('refused');
      return;
    }
    decided.current = true;
    onClose(outcome);
  }

  const units = javaStrip(reason).length;
  const errorId = `${id}-reason-error`;
  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`}
    aria-describedby={`${id}-body`} onKeyDown={trapFocus}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the command in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    <form className="stack" noValidate onSubmit={(event) => void submit(event)}>
      <h2 id={`${id}-title`}>{t('dialogTitle')}</h2>
      <p id={`${id}-body`} className="mb-0">{t('dialogBody')}</p>
      <div className="field">
        <label htmlFor={`${id}-reason`}>{t('reasonLabel')}</label>
        <textarea ref={reasonInput} id={`${id}-reason`} className="input review-reason" rows={4} value={reason}
          disabled={busy} aria-invalid={invalid ? true : undefined}
          aria-describedby={[invalid ? errorId : '', `${id}-count`].filter(Boolean).join(' ')}
          onChange={(event) => { setReason(event.target.value); setInvalid(null); }} />
        <p id={`${id}-count`} className={units > noteMaxLength ? 'hint mb-0 field-error' : 'hint mb-0'}>
          {t('counter', { count: units })}</p>
        {invalid && <p id={errorId} role="alert" className="field-error mb-0">
          {invalid === 'refused' ? t('invalidReason') : t(`reasonInvalid.${invalid}`)}</p>}
      </div>
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('keep')}</button>
        <button type="submit" className="btn btn-danger" disabled={busy}>{t('confirm')}</button>
      </div>
    </form>
  </dialog>;
}
