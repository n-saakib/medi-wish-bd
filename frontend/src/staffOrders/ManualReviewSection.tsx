'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { javaStrip, noteMaxLength, noteProblem } from '../lib/noteText';
import {
  approveStaffOrder, loadStaffOrderDetail, rejectStaffOrder, type ReviewDecision, type StaffOrderDetail,
  type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { trapFocus } from '../shell/trapFocus';

/** What a review command left to say on the detail page. */
export type ReviewNotice = 'approved' | 'rejected' | 'stale' | 'reviewWentThrough';
/** A finished review command: the detail to show, and a notice or a failure (whose **Try again** only reloads). */
export type ReviewOutcome = { order?: StaffOrderDetailResult; notice?: ReviewNotice; failure?: ErrorMessageKey };

type Props = {
  order: Pick<StaffOrderDetail, 'id' | 'version'>;
  /** Ticket 39 D20: the visible revision; above 1 the Approve button reads "Approve contents v{revision}". */
  revision: number;
  /** The signed-in username: a lost answer whose reload shows this user's decision went through. */
  username: string;
  /** Whether **Approve** is the page's primary action: only when **Confirm order** is not shown (Ticket 37 D18). */
  primary: boolean;
  /** Called once a command has finished; the dialog has closed by then. */
  onOutcome: (outcome: ReviewOutcome) => void;
};

/** Whether `reason` may hide a committed command: no answer, an unreadable answer or a server failure (§7.2). */
function uncertain(reason: unknown): boolean {
  return !(reason instanceof ApiError) || reason.status === 0 || reason.code === 'INVALID_RESPONSE' || reason.status >= 500;
}

/**
 * Ticket 37: the **Manual review** card of a staff Order detail, shown by the parent only while review is pending and
 * the Order is Placed or Confirmed. **Approve** and **Reject order** each open a dialog; the command's outcome goes to
 * the parent, which shows the returned or reloaded detail.
 */
export function ManualReviewSection({ order, revision, username, primary, onOutcome }: Props) {
  const t = useTranslations('manualReview');
  const { authenticatedFetch } = useSession();
  const [open, setOpen] = useState<ReviewDecision | null>(null);
  const approveButton = useRef<HTMLButtonElement>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => {
    (open === 'REJECTED' ? rejectButton : approveButton).current?.focus();
  }, [open]);

  /**
   * Sends one command. `200` shows the answer. A `409` (every refusal, D5) or an uncertain failure reloads once: a
   * `409` is stale; after an uncertain failure a still pending review keeps the failure, this user's decision of the
   * attempted kind went through, and anything else is stale. A `404` is not found; other refusals keep the page and
   * show the failure. A `400` on a rejection is answered inside the dialog (`'invalid'`).
   */
  async function send(decision: ReviewDecision, reason: string): Promise<ReviewOutcome | 'invalid'> {
    try {
      const answered = decision === 'APPROVED'
        ? await approveStaffOrder({ authenticatedFetch }, order.id, order.version)
        : await rejectStaffOrder({ authenticatedFetch }, order.id, order.version, reason);
      return { order: { kind: 'found', order: answered }, notice: decision === 'APPROVED' ? 'approved' : 'rejected' };
    } catch (failure) {
      const stale = failure instanceof ApiError && failure.code === 'STALE_UPDATE';
      if (failure instanceof ApiError && failure.status === 404) return { order: { kind: 'notFound' } };
      if (decision === 'REJECTED' && failure instanceof ApiError && failure.status === 400) return 'invalid';
      if (!stale && !uncertain(failure)) return { failure: errorMessageKey(failure) };
      try {
        const reloaded = await loadStaffOrderDetail({ authenticatedFetch }, order.id);
        if (stale || reloaded.kind === 'notFound') return { order: reloaded, ...(stale ? { notice: 'stale' } : {}) };
        if (reloaded.order.review === 'PENDING') return { order: reloaded, failure: errorMessageKey(failure) };
        const latest = reloaded.order.reviews.at(-1);
        const mine = latest?.decision === decision && latest.actor === username;
        return { order: reloaded, notice: mine ? 'reviewWentThrough' : 'stale' };
      } catch (reloadFailure) {
        return { failure: errorMessageKey(stale ? reloadFailure : failure) };
      }
    }
  }

  return <section className="card" aria-labelledby="manual-review-heading">
    <div className="card-head"><h2 id="manual-review-heading">{t('heading')}</h2></div>
    <div className="card-body stack-s">
      <p className="mb-0">{t('text')}</p>
      <div className="row">
        <button ref={approveButton} type="button" className={primary ? 'btn btn-primary' : 'btn btn-secondary'}
          onClick={() => setOpen('APPROVED')}>{revision > 1 ? t('approveContents', { revision }) : t('approve')}</button>
        <button ref={rejectButton} type="button" className="btn btn-danger-outline"
          onClick={() => setOpen('REJECTED')}>{t('reject')}</button>
      </div>
    </div>
    {open && <ReviewDialog decision={open} returnFocus={returnFocus} send={send}
      onClose={(outcome) => { setOpen(null); if (outcome) onOutcome(outcome); }} />}
  </section>;
}

/**
 * The approve confirmation or the reject dialog with its required reason. The reason has no `maxLength`: the counter
 * shows an overflow (e.g. 501/500) and the check refuses it, in UTF-16 code units after Java's strip (D10).
 */
function ReviewDialog({ decision, returnFocus, send, onClose }: {
  decision: ReviewDecision; returnFocus: () => void;
  send: (decision: ReviewDecision, reason: string) => Promise<ReviewOutcome | 'invalid'>;
  onClose: (outcome?: ReviewOutcome) => void;
}) {
  const t = useTranslations('manualReview');
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const flight = useRef(false);
  // Set when an outcome closes the dialog: the parent places focus, so the cleanup does not return it.
  const decided = useRef(false);
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState<'required' | 'tooLong' | 'control' | 'refused' | null>(null);
  const [busy, setBusy] = useState(false);
  const rejecting = decision === 'REJECTED';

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
    const stripped = javaStrip(reason);
    if (rejecting) {
      const problem = noteProblem(reason);
      setInvalid(problem);
      if (problem) {
        reasonInput.current?.focus();
        return;
      }
    }
    flight.current = true;
    setBusy(true);
    let outcome: ReviewOutcome | 'invalid';
    try {
      outcome = await send(decision, stripped);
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
      <h2 id={`${id}-title`}>{t(rejecting ? 'rejectTitle' : 'approveTitle')}</h2>
      <p id={`${id}-body`} className="mb-0">{t(rejecting ? 'rejectBody' : 'approveBody')}</p>
      {rejecting && <div className="field">
        <label htmlFor={`${id}-reason`}>{t('reasonLabel')}</label>
        <textarea ref={reasonInput} id={`${id}-reason`} className="input review-reason" rows={4} value={reason}
          disabled={busy} aria-invalid={invalid ? true : undefined}
          aria-describedby={[invalid ? errorId : '', `${id}-count`].filter(Boolean).join(' ')}
          onChange={(event) => { setReason(event.target.value); setInvalid(null); }} />
        <p id={`${id}-count`} className={units > noteMaxLength ? 'hint mb-0 field-error' : 'hint mb-0'}>
          {t('reasonCount', { count: units, max: noteMaxLength })}</p>
        {invalid && <p id={errorId} role="alert" className="field-error mb-0">
          {invalid === 'refused' ? t('checkReason') : t(`reasonInvalid.${invalid}`)}</p>}
      </div>}
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>
          {t(rejecting ? 'keepOrder' : 'keepReviewing')}</button>
        <button type="submit" className={rejecting ? 'btn btn-danger' : 'btn btn-primary'} disabled={busy}>
          {t(rejecting ? 'reject' : 'approve')}</button>
      </div>
    </form>
  </dialog>;
}
