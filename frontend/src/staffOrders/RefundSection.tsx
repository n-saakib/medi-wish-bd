'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { formatDateTime } from '../lib/dateTime';
import { javaStrip, noteMaxLength, noteProblem } from '../lib/noteText';
import {
  collectionAmountMinor, loadStaffOrderDetail, minorMoney, moneyMinor, refundAmountProblem, reviewRefund,
  type RefundDecision, type RefundEntry, type StaffOrderDetail, type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { trapFocus } from '../shell/trapFocus';

/** What a review left to say on the detail page: its success, the reload's "went through" or "stale". */
export type RefundNotice = 'refundApproved' | 'refundRejected' | 'refundWentThrough' | 'stale';
/**
 * A finished review: the detail to show and the notice to tell, or the failure of the reload after a `409` (shown on the
 * page with **Try again**). Any other failure never gets here; the dialog keeps it.
 */
export type RefundOutcome = { order?: StaffOrderDetailResult; notice?: RefundNotice; failure?: ErrorMessageKey };
type Order = Pick<StaffOrderDetail, 'id' | 'version' | 'payment'>;
type Session = Parameters<typeof loadStaffOrderDetail>[0];
/** A review's end: the outcome that closes the dialog, or `keep` (a `400` or another failure) that leaves it open. */
type Sent = { outcome: RefundOutcome } | { keep: 'badRequest' | ErrorMessageKey };

/** Whether `reason` may hide a committed decision: no answer, an unreadable answer or a server failure (A9). */
function uncertain(reason: unknown): boolean {
  return !(reason instanceof ApiError) || reason.status === 0 || reason.code === 'INVALID_RESPONSE' || reason.status >= 500;
}

/**
 * Whether the reloaded `order` shows this user's decision on the reviewed request (A9): the entry (by id) was decided by
 * `username` with the outcome sent, and for an approval with the amount sent. Only called for a version that moved on.
 */
function wentThrough(order: StaffOrderDetail, entryId: string, decision: RefundDecision, username: string): boolean {
  const entry = order.payment.refunds.find((candidate) => candidate.id === entryId);
  if (!entry || entry.decidedBy !== username) return false;
  if (decision.outcome === 'REJECT') return entry.state === 'REJECTED';
  return entry.state === 'APPROVED' && entry.approvedAmount !== null
    && moneyMinor(entry.approvedAmount) === collectionAmountMinor(decision.amount);
}

/**
 * Sends one review (A9). `200` is the outcome. A `404` is not found; a `409` always closes the dialog and reloads: stale, or
 * the reload's failure for the page; a `400` and any other certain failure (a `403` for the Order's own customer, say)
 * keep the dialog. An uncertain failure reloads once: an unchanged version (or a failed reload) keeps the failure, this
 * user's decision of the kind sent went through, and anything else is stale. A resend is never needed: it gets a `409`.
 */
async function send(session: Session, order: Order, entryId: string, decision: RefundDecision, username: string): Promise<Sent> {
  try {
    const answered = await reviewRefund(session, order.id, order.version, decision);
    return { outcome: { order: { kind: 'found', order: answered },
      notice: decision.outcome === 'APPROVE' ? 'refundApproved' : 'refundRejected' } };
  } catch (failure) {
    const stale = failure instanceof ApiError && failure.code === 'STALE_UPDATE';
    if (failure instanceof ApiError && failure.status === 404) return { outcome: { order: { kind: 'notFound' } } };
    if (failure instanceof ApiError && failure.status === 400) return { keep: 'badRequest' };
    if (!stale && !uncertain(failure)) return { keep: errorMessageKey(failure) };
    try {
      const reloaded = await loadStaffOrderDetail(session, order.id);
      if (stale || reloaded.kind === 'notFound') return { outcome: { order: reloaded, ...(stale ? { notice: 'stale' as const } : {}) } };
      if (reloaded.order.version === order.version) return { keep: errorMessageKey(failure) };
      return { outcome: { order: reloaded,
        notice: wentThrough(reloaded.order, entryId, decision, username) ? 'refundWentThrough' : 'stale' } };
    } catch (reloadFailure) {
      return stale ? { outcome: { failure: errorMessageKey(reloadFailure) } } : { keep: errorMessageKey(failure) };
    }
  }
}

type Props = {
  order: Order;
  /** The signed-in username: a lost answer whose reload shows this user's decision went through. */
  username: string;
  /** True while a page reload is in flight: **Review refund** is hidden so a late reload can't overwrite a decision. */
  locked: boolean;
  /** Whether **Review refund** is the page's primary action: only when the header shows none. */
  primary: boolean;
  /** Called when a decision starts, so the page clears its last notice and the next outcome is announced again. */
  onStart: () => void;
  /** Called once a decision has finished; the dialog has closed by then. */
  onOutcome: (outcome: RefundOutcome) => void;
};

const chipClass = { PENDING_REVIEW: 'chip chip-warn', APPROVED: 'chip chip-info', REJECTED: 'chip chip-danger', WITHDRAWN: 'chip' };

/**
 * Ticket 35 (plan 8.2): the Refund section of a staff Order detail, in the payment slot after the Payment disclosure.
 * Shown once cash is collected or a request exists: the three totals, the latest request with its decision, earlier
 * requests behind a disclosure and, for a pending request, **Review refund**. The Order's own customer is told another
 * staff member must decide (Q13b); nothing is offered. Recording that money was sent is Ticket 36's.
 */
export function RefundSection({ order, username, locked, primary, onStart, onOutcome }: Props) {
  const t = useTranslations('staffOrders.refund');
  const currency = useTranslations('storefront')('currency');
  const staff = useTranslations('staffOrders');
  const taka = (amount: string) => formatTaka(amount, currency);
  const { payment } = order;
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const decided = useRef(false);
  const returnFocus = useCallback(() => { if (!decided.current) button.current?.focus(); }, []);
  if (moneyMinor(payment.collected) === 0n && payment.refunds.length === 0) return null;
  const latest = payment.refunds.at(-1);
  const earlier = payment.refunds.slice(0, -1);
  const pending = payment.refunds.find((entry) => entry.state === 'PENDING_REVIEW');
  const actor = (name: string | null) => name ?? staff('formerStaff');
  return <section className="card card-pad" aria-labelledby={headingId}>
    <h3 id={headingId}>{t('title')}</h3>
    <div className="totals small mt-16">
      <div><span>{t('completed')}</span><span>{taka(payment.refunded)}</span></div>
      <div><span>{t('open')}</span><span>{taka(payment.openRefund)}</span></div>
      <div><span>{t('refundable')}</span><span>{taka(payment.refundable)}</span></div>
    </div>
    {latest && <div className="stack-s mt-16">
      <div className="row">
        <span className={chipClass[latest.state]}>{t(`state.${latest.state}`)}</span>
        <strong>{t(`source.${latest.source}`)}</strong>
      </div>
      <p className="mb-0">{t('requested', { amount: taka(latest.requestedAmount), time: formatDateTime(latest.requestedAt) })}</p>
      {latest.customerReason !== null && <p className="mb-0 review-reason">{latest.customerReason}</p>}
      <Decision entry={latest} taka={taka} actor={actor} />
    </div>}
    {earlier.length > 0 && <details className="mt-16">
      <summary>{t('earlier', { count: earlier.length })}</summary>
      <ul className="small mt-16 stack-s">
        {earlier.map((entry) => <li key={entry.id}>
          {t('earlierItem', { state: t(`state.${entry.state}`), source: t(`sourceShort.${entry.source}`),
            amount: taka(entry.approvedAmount ?? entry.requestedAmount), time: formatDateTime(entry.requestedAt) })}
          {entry.customerReason !== null && <p className="review-reason mb-0">{entry.customerReason}</p>}
          {entry.decisionReason !== null && <p className="review-reason mb-0">{entry.decisionReason}</p>}
        </li>)}
      </ul>
    </details>}
    {pending && payment.ownOrder && <p className="small muted mb-0 mt-16">{t('ownOrder')}</p>}
    {pending && !payment.ownOrder && !locked && <div className="mt-16">
      <button ref={button} type="button" className={primary ? 'btn btn-primary' : 'btn btn-secondary'}
        onClick={() => { decided.current = false; setOpen(true); }}>{t('review')}</button>
    </div>}
    {open && pending && <ReviewDialog order={order} pending={pending} username={username} returnFocus={returnFocus} onStart={onStart}
      onClose={(outcome) => { decided.current = outcome !== undefined; setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </section>;
}

/** The decision's own lines: who decided what and when, then the reason. Nothing while the request is pending. */
function Decision({ entry, taka, actor }: { entry: RefundEntry; taka: (amount: string) => string; actor: (name: string | null) => string }) {
  const t = useTranslations('staffOrders.refund');
  if (entry.state === 'PENDING_REVIEW' || entry.decidedAt === null) return null;
  const time = formatDateTime(entry.decidedAt);
  const line = entry.state === 'APPROVED'
    ? t('approvedLine', { amount: taka(entry.approvedAmount as string), actor: actor(entry.decidedBy), time })
    : entry.state === 'REJECTED' ? t('rejectedLine', { actor: actor(entry.decidedBy), time })
      : t('withdrawnLine', { actor: actor(entry.decidedBy), time });
  return <>
    <p className="mb-0">{line}</p>
    {entry.decisionReason !== null && <p className="mb-0 review-reason">{entry.decisionReason}</p>}
  </>;
}

type Choice = 'APPROVE' | 'REJECT' | null;
type Problems = { reason?: 'required' | 'tooLong' | 'control'; failure?: string };

/**
 * The review dialog (plan 8.2): a Decision (none chosen at first), the Amount for Approve only, a required Reason and one
 * primary whose label follows the choice. Approve stays disabled until the amount is within `minApproval` and the cap; the
 * amount is prefilled only for an excess-cash request. A failure other than `409` and `404` keeps the dialog and its inputs.
 */
function ReviewDialog({ order, pending, username, returnFocus, onStart, onClose }: {
  order: Order; pending: RefundEntry; username: string; returnFocus: () => void; onStart: () => void;
  onClose: (outcome?: RefundOutcome) => void;
}) {
  const t = useTranslations('staffOrders.refund');
  const reasonCopy = useTranslations('collection.reasonInvalid');
  const errors = useTranslations('errors');
  const currency = useTranslations('storefront')('currency');
  const { authenticatedFetch } = useSession();
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const { payment } = order;
  const taka = (amount: string) => formatTaka(amount, currency);
  const collected = moneyMinor(payment.collected);
  const refunded = moneyMinor(payment.refunded);
  const cap = minorMoney(collected > refunded ? collected - refunded : 0n);
  // Nothing left to refund (a request that outlived a void, say): only Reject is possible (D19, C20).
  const noCap = collected <= refunded;
  const floor = payment.minApproval ?? '0.01';
  const hasFloor = moneyMinor(floor) > 1n;
  const [choice, setChoice] = useState<Choice>(null);
  const [amount, setAmount] = useState(pending.source === 'COLLECTION_EXCESS' ? pending.requestedAmount : '');
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      returnFocus();
    };
  }, [returnFocus]);
  // A kept failure or a missing reason returns focus to its field once the disabled controls are enabled again.
  useEffect(() => {
    if (!busy && problems.failure) (choice === 'APPROVE' ? amountInput : reasonInput).current?.focus();
    else if (!busy && problems.reason) reasonInput.current?.focus();
  }, [problems, busy, choice]);

  function close() {
    if (!flight.current) onClose();
  }

  const amountProblem = refundAmountProblem(amount, floor, cap);
  const typed = amount !== '' && amountProblem !== null;
  const approvable = choice === 'APPROVE' && amountProblem === null;
  const exact = collectionAmountMinor(amount);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current || choice === null || (choice === 'APPROVE' && !approvable)) return;
    const found = noteProblem(reason);
    setProblems({ reason: found ?? undefined });
    if (found) return;
    const stripped = javaStrip(reason);
    const decision: RefundDecision = choice === 'APPROVE'
      ? { outcome: 'APPROVE', amount: minorMoney(exact as bigint), reason: stripped } : { outcome: 'REJECT', reason: stripped };
    flight.current = true;
    setBusy(true);
    onStart();
    let sent: Sent;
    try {
      sent = await send({ authenticatedFetch }, order, pending.id, decision, username);
    } finally {
      flight.current = false;
      setBusy(false);
    }
    if ('keep' in sent) {
      setProblems({ failure: sent.keep === 'badRequest' ? t('badRequest') : errors(sent.keep) });
      return;
    }
    onClose(sent.outcome);
  }

  const amountHints = [`${id}-upto`, hasFloor ? `${id}-floor` : pending.source === 'CUSTOMER' && moneyMinor(payment.excess) > 0n ? `${id}-excess` : '']
    .filter(Boolean);
  const reasonError = `${id}-reason-error`;
  const join = (...ids: (string | false | undefined)[]) => ids.filter(Boolean).join(' ') || undefined;
  const label = choice === 'REJECT' ? t('rejectLabel')
    : approvable ? t('approveLabel', { amount: taka(minorMoney(exact as bigint)) }) : t('approvePlain');
  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}
    onKeyDown={trapFocus} onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the decision in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    <form className="stack" noValidate onSubmit={(event) => void submit(event)}>
      <h2 id={`${id}-title`}>{t('dialogTitle')}</h2>
      <p id={`${id}-body`} className="mb-0">{t('summary', { amount: taka(pending.requestedAmount) })}</p>
      <fieldset className="stack-s" disabled={busy}>
        <legend className="profile-label">{t('decision')}</legend>
        {(['APPROVE', 'REJECT'] as const).map((value) => <label key={value} className={`choice${choice === value ? ' is-selected' : ''}`}>
          <input type="radio" name={`${id}-decision`} value={value} checked={choice === value}
            disabled={value === 'APPROVE' && noCap} aria-describedby={value === 'APPROVE' && noCap ? `${id}-nocap` : undefined}
            onChange={() => { setChoice(value); setProblems({}); }} />
          <span>{t(value === 'APPROVE' ? 'approve' : 'reject')}</span>
        </label>)}
        {noCap && <p id={`${id}-nocap`} className="hint mb-0">{t('rejectOnly')}</p>}
      </fieldset>
      {choice === 'APPROVE' && <div className="field">
        <label htmlFor={`${id}-amount`}>{t('amountLabel')}</label>
        <input ref={amountInput} id={`${id}-amount`} className="input" type="text" inputMode="decimal" autoComplete="off"
          value={amount} disabled={busy} aria-invalid={typed ? true : undefined}
          aria-describedby={join(...amountHints, typed && `${id}-amount-error`)}
          onChange={(event) => { setAmount(event.target.value); setProblems({}); }} />
        <p id={`${id}-upto`} className="hint mb-0">{t('upTo', { amount: taka(cap) })}</p>
        {hasFloor ? <p id={`${id}-floor`} className="hint mb-0">{t('atLeast', { amount: taka(floor) })}</p>
          : pending.source === 'CUSTOMER' && moneyMinor(payment.excess) > 0n
            && <p id={`${id}-excess`} className="hint mb-0">{t('includesExcess', { amount: taka(payment.excess) })}</p>}
        {typed && <p id={`${id}-amount-error`} className="field-error mb-0">
          {amountProblem === 'invalid' ? t('amountInvalid')
            : amountProblem === 'belowFloor' ? t('amountBelow', { amount: taka(floor) }) : t('amountAbove', { amount: taka(cap) })}</p>}
      </div>}
      {choice !== null && <div className="field">
        <label htmlFor={`${id}-reason`}>{t('reasonLabel')}</label>
        <textarea ref={reasonInput} id={`${id}-reason`} className="input review-reason" rows={3} maxLength={noteMaxLength}
          value={reason} disabled={busy} aria-required="true" aria-invalid={problems.reason ? true : undefined}
          aria-describedby={join(`${id}-reason-hint`, problems.reason && reasonError)}
          onChange={(event) => { setReason(event.target.value); setProblems({}); }} />
        <p id={`${id}-reason-hint`} className="hint mb-0">{t(choice === 'APPROVE' ? 'reasonHintApprove' : 'reasonHintReject')}</p>
        {problems.reason && <p id={reasonError} role="alert" className="field-error mb-0">{reasonCopy(problems.reason)}</p>}
        {choice === 'APPROVE' && <p className="hint mb-0">{t('approveNote')}</p>}
        {choice === 'REJECT' && hasFloor && <p className="hint mb-0">{t('rejectOpensExcess', { amount: taka(floor) })}</p>}
      </div>}
      {problems.failure && <p role="alert" className="field-error mb-0">{problems.failure}</p>}
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('close')}</button>
        <button type="submit" className="btn btn-primary" disabled={busy || choice === null || (choice === 'APPROVE' && !approvable)}>
          {label}</button>
      </div>
    </form>
  </dialog>;
}
