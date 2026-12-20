'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { ApiError, errorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { formatDate } from '../lib/dateTime';
import { javaStrip, noteMaxLength, noteProblem } from '../lib/noteText';
import type { CustomerPayment, TrackedOrder } from '../lib/orders';
import { Alert } from '../shell/Alert';
import { trapFocus } from '../shell/trapFocus';

/** What the account or guest side gives the panel: the Order it holds, or why there is none to show. */
export type RefundResult<T extends TrackedOrder> = { kind: 'found'; order: T } | { kind: 'notFound' } | { kind: 'noAccess' };

export type RefundGateway<T extends TrackedOrder> = {
  /** Sends the stripped reason and returns the Order the server answers with; a refusal throws the bounded `ApiError`. */
  submit: (reason: string) => Promise<RefundResult<T>>;
  /** Rereads the Order after a refusal that means the page is out of date. */
  reload: () => Promise<RefundResult<T>>;
};

type Props<T extends TrackedOrder> = {
  payment: CustomerPayment;
  gateway: RefundGateway<T>;
  /** Replaces the snapshot the page shows. */
  onOrder: (order: T) => void;
  /** The Order can no longer be shown: not found (account) or access ended (guest). */
  onGone: (kind: 'notFound' | 'noAccess') => void;
};

const chipClass = { REQUESTED: 'chip chip-warn', APPROVED: 'chip chip-info', REJECTED: 'chip chip-danger', REFUNDED: 'chip chip-success' };

/**
 * Ticket 35 (plan 8.1): the customer's refund block under the products card. One chip says where the latest request
 * stands, with the customer's reason and, once decided, the store's; **Request a refund** appears only when the server
 * says a request may be made. Ticket 36 adds the **Refunded** chip with the date the money was sent. Its dialog sends one reason (no amount: the whole paid amount is asked for) and the page is
 * then replaced from the answer. An answer that carries another request than the text sent (a stale page meeting an
 * excess-cash or approved request) is not success: the dialog closes and the stale alert says the text was not stored (A9).
 */
export function RefundPanel<T extends TrackedOrder>({ payment, gateway, onOrder, onGone }: Props<T>) {
  const t = useTranslations('orders.refund');
  const locale = useLocale() as Locale;
  const errors = useTranslations('errors');
  const currency = useTranslations('storefront')('currency');
  const { refund, canRequestRefund } = payment;
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<'sent' | 'stale' | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const chip = useRef<HTMLSpanElement>(null);
  const decided = useRef(false);
  const returnFocus = useCallback(() => { if (!decided.current) button.current?.focus(); }, []);
  // The chip takes focus after a successful request, so the result is read where it appears.
  useEffect(() => { if (notice === 'sent') chip.current?.focus(); }, [notice]);

  const stale = notice === 'stale' && <Alert tone="warn" urgent focusOnShow>{errors('staleUpdate')}</Alert>;
  const status = <div role="status">{notice === 'sent' && <p className="small muted mb-0">{t('sent')}</p>}</div>;
  if (!refund && !canRequestRefund) return <>{stale}{status}</>;
  return <>
    {stale}
    <section className="card card-pad stack-s" aria-label={t('label')}>
      {refund && <div className="stack-s">
        <div className="row">
          <span ref={chip} tabIndex={-1} className={chipClass[refund.state]}>
            {refund.state === 'REQUESTED' ? t('requested')
              : refund.state === 'APPROVED' ? t('approved', { amount: formatTaka(refund.amount as string, currency, locale) })
                : refund.state === 'REFUNDED' ? t('refunded', { amount: formatTaka(refund.amount as string, currency, locale) })
                  : t('rejected')}</span>
          {refund.earlierRejectionReason !== null
            && <span className="small muted review-reason">{t('earlierRejection', { reason: refund.earlierRejectionReason })}</span>}
        </div>
        {refund.refundedOn !== null && <p className="small muted mb-0">{t('sentOn', { date: formatDate(refund.refundedOn, locale) })}</p>}
        {refund.reason !== null && <p className="mb-0 review-reason">{t('yourReason', { reason: refund.reason })}</p>}
        {refund.decisionReason !== null && <p className="mb-0 review-reason">{t('ourReason', { reason: refund.decisionReason })}</p>}
      </div>}
      {status}
      {canRequestRefund && <div>
        <button ref={button} type="button" className="btn btn-secondary"
          onClick={() => { decided.current = false; setNotice(null); setOpen(true); }}>{t('request')}</button>
      </div>}
    </section>
    {open && <RequestDialog gateway={gateway} returnFocus={returnFocus}
      onClose={() => { setOpen(false); }}
      onOrder={(order, sent) => {
        decided.current = true;
        onOrder(order);
        // The answer is a success only when it carries the request just sent; anything else says the text was not stored.
        setNotice(order.payment.refund?.state === 'REQUESTED' && order.payment.refund.reason === sent ? 'sent' : 'stale');
        setOpen(false);
      }}
      onStale={(result) => {
        decided.current = true;
        if (result.kind === 'found') onOrder(result.order); else onGone(result.kind);
        setNotice('stale');
        setOpen(false);
      }}
      onGone={(kind) => { decided.current = true; onGone(kind); setOpen(false); }} />}
  </>;
}

type DialogProps<T extends TrackedOrder> = {
  gateway: RefundGateway<T>;
  returnFocus: () => void;
  onClose: () => void;
  onOrder: (order: T, sent: string) => void;
  onStale: (result: RefundResult<T>) => void;
  onGone: (kind: 'noAccess') => void;
};

/**
 * The request dialog: one required reason (`noteText` rules, 500 units). While a request is in flight both buttons and
 * Escape are inert, so a double press sends one request. A network failure or server error keeps the dialog and its text
 * with a danger alert and an enabled **Submit** (the server answers a repeat with the same request, D13); a `409` or a
 * `404` rereads the Order and closes; a `400` is a field error; a guest `401` ends the view.
 */
function RequestDialog<T extends TrackedOrder>({ gateway, returnFocus, onClose, onOrder, onStale, onGone }: DialogProps<T>) {
  const t = useTranslations('orders.refund');
  const invalid = useTranslations('orders.refund.reasonInvalid');
  const errors = useTranslations('errors');
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const flight = useRef(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<'required' | 'tooLong' | 'control' | 'badRequest' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      returnFocus();
    };
  }, [returnFocus]);
  // A kept failure returns focus to the field once the disabled Submit is enabled again.
  useEffect(() => { if ((failure || problem) && !busy) field.current?.focus(); }, [failure, problem, busy]);

  function close() {
    if (!flight.current) onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current) return;
    const found = noteProblem(reason);
    setProblem(found);
    setFailure(null);
    if (found) return;
    const stripped = javaStrip(reason);
    flight.current = true;
    setBusy(true);
    let settled: (() => void) | null = null;
    try {
      const answered = await gateway.submit(stripped);
      if (answered.kind === 'found') settled = () => onOrder(answered.order, stripped);
      else if (answered.kind === 'noAccess') settled = () => onGone('noAccess');
      else settled = () => onStale(answered);
    } catch (reasonFailed) {
      if (reasonFailed instanceof ApiError && (reasonFailed.code === 'STALE_UPDATE' || reasonFailed.status === 404)) {
        try {
          const reloaded = await gateway.reload();
          settled = () => onStale(reloaded);
        } catch (reloadFailed) {
          setFailure(errors(errorMessageKey(reloadFailed)));
        }
      } else if (reasonFailed instanceof ApiError && reasonFailed.status === 400) setProblem('badRequest');
      else setFailure(errors(errorMessageKey(reasonFailed)));
    } finally {
      flight.current = false;
      setBusy(false);
    }
    settled?.();
  }

  const errorId = `${id}-reason-error`;
  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`} onKeyDown={trapFocus}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the request in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    <form className="stack" noValidate onSubmit={(event) => void submit(event)}>
      <h2 id={`${id}-title`}>{t('dialogTitle')}</h2>
      <div className="field">
        <label htmlFor={`${id}-reason`}>{t('reasonLabel')}</label>
        <textarea ref={field} id={`${id}-reason`} className="input review-reason" rows={4} maxLength={noteMaxLength}
          value={reason} aria-required="true" aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? errorId : undefined}
          onChange={(event) => { setReason(event.target.value); setProblem(null); }} />
        {problem && <p id={errorId} role="alert" className="field-error mb-0">
          {problem === 'badRequest' ? t('badRequest') : invalid(problem)}</p>}
      </div>
      {failure && <Alert tone="danger">{failure}</Alert>}
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('close')}</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{t('submit')}</button>
      </div>
    </form>
  </dialog>;
}
