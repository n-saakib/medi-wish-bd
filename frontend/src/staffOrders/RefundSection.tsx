'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { dhakaDateValue, formatDate, formatDateTime } from '../lib/dateTime';
import { digitHandlers, latinDigits } from '../lib/digits';
import { javaStrip, noteMaxLength, noteProblem } from '../lib/noteText';
import { isCalendarDate } from '../lib/discounts';
import {
  collectionAmountMinor, loadStaffOrderDetail, minorMoney, moneyMinor, recordRefund, referenceProblem,
  refundAmountProblem, refundRecordProblem, reviewRefund,
  type RefundDecision, type RefundEntry, type RefundRecordBody, type StaffOrderDetail, type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { trapFocus } from '../shell/trapFocus';

/** What a review or record left to say on the detail page: its success, the reload's "went through" or "stale". */
export type RefundNotice = 'refundApproved' | 'refundRejected' | 'refundWentThrough' | 'refundRecorded'
  | 'refundRecordWentThrough' | 'stale';
/**
 * A finished review or record: the detail to show and the notice to tell, or the failure of the reload after a `409` (shown on the
 * page with **Try again**). Any other failure never gets here; the dialog keeps it.
 */
export type RefundOutcome = { order?: StaffOrderDetailResult; notice?: RefundNotice; failure?: ErrorMessageKey };
type Order = Pick<StaffOrderDetail, 'id' | 'version' | 'payment'>;
type Session = Parameters<typeof loadStaffOrderDetail>[0];
/** A command's end: the outcome that closes the dialog, or `keep` (a `400` or another failure) that leaves it open. */
type Sent = { outcome: RefundOutcome } | { keep: 'badRequest' | ErrorMessageKey };

/** Whether `reason` may hide a committed decision: no answer, an unreadable answer or a server failure (A9). */
function uncertain(reason: unknown): boolean {
  return !(reason instanceof ApiError) || reason.status === 0 || reason.code === 'INVALID_RESPONSE' || reason.status >= 500;
}

/**
 * Whether the reloaded `order` shows this user's decision on the reviewed request (A9): the entry (by id) was decided by
 * `username` with the outcome sent, and for an approval with the amount sent. Only called for a version that moved on.
 */
function reviewWentThrough(order: StaffOrderDetail, entryId: string, decision: RefundDecision, username: string): boolean {
  const entry = order.payment.refunds.find((candidate) => candidate.id === entryId);
  if (!entry || entry.decidedBy !== username) return false;
  if (decision.outcome === 'REJECT') return entry.state === 'REJECTED';
  return entry.state === 'APPROVED' && entry.approvedAmount !== null
    && moneyMinor(entry.approvedAmount) === collectionAmountMinor(decision.amount);
}

/**
 * Whether the reloaded `order` shows this user's record of the approved request (Ticket 36 A8): the entry (by id) is
 * `COMPLETED` with this user as recorder and the amount, date and stripped reference sent. Only called for a version that
 * moved on.
 */
function recordWentThrough(order: StaffOrderDetail, entryId: string, record: RefundRecordBody, username: string): boolean {
  const done = order.payment.refunds.find((candidate) => candidate.id === entryId)?.refund;
  return !!done && done.recordedBy === username && moneyMinor(done.amount) === collectionAmountMinor(record.amount)
    && done.refundedOn === record.refundedOn && done.reference === record.reference;
}

/**
 * Sends one command (A9; Ticket 36 A8). `200` is the outcome (`done`). A `404` is not found; a `409` always closes the
 * dialog and reloads: stale, or the reload's failure for the page; a `400` and any other certain failure (a `403` for the
 * Order's own customer, say) keep the dialog. An uncertain failure reloads once: an unchanged version (or a failed reload)
 * keeps the failure, `confirmed` says this user's command went through (`confirmedNotice`), and anything else is stale. A
 * resend is never needed: it gets a `409`.
 */
async function send(session: Session, order: Order, command: Promise<StaffOrderDetail>, done: RefundNotice,
  confirmed: (reloaded: StaffOrderDetail) => boolean, confirmedNotice: RefundNotice): Promise<Sent> {
  try {
    return { outcome: { order: { kind: 'found', order: await command }, notice: done } };
  } catch (failure) {
    const stale = failure instanceof ApiError && failure.code === 'STALE_UPDATE';
    if (failure instanceof ApiError && failure.status === 404) return { outcome: { order: { kind: 'notFound' } } };
    if (failure instanceof ApiError && failure.status === 400) return { keep: 'badRequest' };
    if (!stale && !uncertain(failure)) return { keep: errorMessageKey(failure) };
    try {
      const reloaded = await loadStaffOrderDetail(session, order.id);
      if (stale || reloaded.kind === 'notFound') return { outcome: { order: reloaded, ...(stale ? { notice: 'stale' as const } : {}) } };
      if (reloaded.order.version === order.version) return { keep: errorMessageKey(failure) };
      return { outcome: { order: reloaded, notice: confirmed(reloaded.order) ? confirmedNotice : 'stale' } };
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
  /** Whether **Review refund** or **Record refund sent** is the page's primary action: only when the header shows none. */
  primary: boolean;
  /** Called when a command starts, so the page clears its last notice and the next outcome is announced again. */
  onStart: () => void;
  /** Called once a command has finished; the dialog has closed by then. */
  onOutcome: (outcome: RefundOutcome) => void;
};

const chipClass = {
  PENDING_REVIEW: 'chip chip-warn', APPROVED: 'chip chip-info', REJECTED: 'chip chip-danger', WITHDRAWN: 'chip',
  COMPLETED: 'chip chip-success',
};

/**
 * Ticket 35 (plan 8.2): the Refund section of a staff Order detail, in the payment slot after the Payment disclosure.
 * Shown once cash is collected or a request exists: the three totals, the latest request with its decision, earlier
 * requests behind a disclosure and, for a pending request, **Review refund**. Ticket 36 adds the evidence of a recorded
 * Refund under its decision and, for an approved request, **Record refund sent**. The Order's own customer is told
 * another staff member must handle it (Q13b, Q3); nothing is offered.
 */
export function RefundSection({ order, username, locked, primary, onStart, onOutcome }: Props) {
  const t = useTranslations('staffOrders.refund');
  const currency = useTranslations('storefront')('currency');
  const staff = useTranslations('staffOrders');
  const locale = useLocale() as Locale;
  const taka = (amount: string) => formatTaka(amount, currency, locale);
  const { payment } = order;
  const headingId = useId();
  const [open, setOpen] = useState<'review' | 'record' | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const decided = useRef(false);
  const returnFocus = useCallback(() => { if (!decided.current) button.current?.focus(); }, []);
  if (moneyMinor(payment.collected) === 0n && payment.refunds.length === 0) return null;
  const latest = payment.refunds.at(-1);
  const earlier = payment.refunds.slice(0, -1);
  const pending = payment.refunds.find((entry) => entry.state === 'PENDING_REVIEW');
  const approved = payment.refunds.find((entry) => entry.state === 'APPROVED');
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
      <p className="mb-0">{t('requested', { amount: taka(latest.requestedAmount), time: formatDateTime(latest.requestedAt, locale) })}</p>
      {latest.customerReason !== null && <p className="mb-0 review-reason">{latest.customerReason}</p>}
      <Decision entry={latest} taka={taka} actor={actor} />
    </div>}
    {earlier.length > 0 && <details className="mt-16">
      <summary>{t('earlier', { count: earlier.length })}</summary>
      <ul className="small mt-16 stack-s">
        {earlier.map((entry) => <li key={entry.id}>
          {t('earlierItem', { state: t(`state.${entry.state}`), source: t(`sourceShort.${entry.source}`),
            amount: taka(entry.refund?.amount ?? entry.approvedAmount ?? entry.requestedAmount), time: formatDateTime(entry.requestedAt, locale) })}
          {entry.customerReason !== null && <p className="review-reason mb-0">{entry.customerReason}</p>}
          <Decision entry={entry} taka={taka} actor={actor} />
        </li>)}
      </ul>
    </details>}
    {(pending || approved) && payment.ownOrder && <p className="small muted mb-0 mt-16">{t('ownOrder')}</p>}
    {(pending || approved) && !payment.ownOrder && !locked && <div className="mt-16">
      <button ref={button} type="button" className={primary ? 'btn btn-primary' : 'btn btn-secondary'}
        onClick={() => { decided.current = false; setOpen(pending ? 'review' : 'record'); }}>
        {pending ? t('review') : t('record.button')}</button>
    </div>}
    {open === 'review' && pending && <ReviewDialog order={order} pending={pending} username={username} returnFocus={returnFocus}
      onStart={onStart}
      onClose={(outcome) => { decided.current = outcome !== undefined; setOpen(null); if (outcome) onOutcome(outcome); }} />}
    {open === 'record' && approved && <RecordDialog order={order} approved={approved} username={username} returnFocus={returnFocus}
      onStart={onStart}
      onClose={(outcome) => { decided.current = outcome !== undefined; setOpen(null); if (outcome) onOutcome(outcome); }} />}
  </section>;
}

/**
 * The decision's own lines: who decided what and when, then the reason; for a completed request the evidence of its
 * Refund (Ticket 36 8.2): what was sent, the money date, who recorded it and the reference, then the note. Nothing while the
 * request is pending.
 */
function Decision({ entry, taka, actor }: { entry: RefundEntry; taka: (amount: string) => string; actor: (name: string | null) => string }) {
  const t = useTranslations('staffOrders.refund');
  const locale = useLocale() as Locale;
  if (entry.state === 'PENDING_REVIEW' || entry.decidedAt === null) return null;
  const time = formatDateTime(entry.decidedAt, locale);
  const { refund } = entry;
  const line = entry.state === 'APPROVED' || entry.state === 'COMPLETED'
    ? t('approvedLine', { amount: taka(entry.approvedAmount as string), actor: actor(entry.decidedBy), time })
    : entry.state === 'REJECTED' ? t('rejectedLine', { actor: actor(entry.decidedBy), time })
      : t('withdrawnLine', { actor: actor(entry.decidedBy), time });
  return <>
    <p className="mb-0">{line}</p>
    {entry.decisionReason !== null && <p className="mb-0 review-reason">{entry.decisionReason}</p>}
    {refund && <>
      <p className="mb-0 review-reason">{t('evidence', { amount: taka(refund.amount), date: formatDate(refund.refundedOn, locale),
        actor: actor(refund.recordedBy), reference: refund.reference })}</p>
      {refund.note !== null && <p className="mb-0 review-reason">{refund.note}</p>}
    </>}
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
  const locale = useLocale() as Locale;
  const { authenticatedFetch } = useSession();
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const { payment } = order;
  const taka = (amount: string) => formatTaka(amount, currency, locale);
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

  // The amount is a typed numeric field: Bengali digits stand for the Latin digits they show.
  const latinAmount = latinDigits(amount);
  const amountProblem = refundAmountProblem(latinAmount, floor, cap);
  const typed = amount !== '' && amountProblem !== null;
  const approvable = choice === 'APPROVE' && amountProblem === null;
  const exact = collectionAmountMinor(latinAmount);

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
      const session = { authenticatedFetch };
      sent = await send(session, order, reviewRefund(session, order.id, order.version, decision),
        decision.outcome === 'APPROVE' ? 'refundApproved' : 'refundRejected',
        (reloaded) => reviewWentThrough(reloaded, pending.id, decision, username), 'refundWentThrough');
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

  // Ticket 36 D12: excess cash already handed back is no longer excess.
  const unreturned = moneyMinor(payment.excess) > refunded ? moneyMinor(payment.excess) - refunded : 0n;
  const amountHints = [`${id}-upto`, hasFloor ? `${id}-floor` : pending.source === 'CUSTOMER' && unreturned > 0n ? `${id}-excess` : '']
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
          {...digitHandlers((next) => { setAmount(next); setProblems({}); })} />
        <p id={`${id}-upto`} className="hint mb-0">{t('upTo', { amount: taka(cap) })}</p>
        {hasFloor ? <p id={`${id}-floor`} className="hint mb-0">{t('atLeast', { amount: taka(floor) })}</p>
          : pending.source === 'CUSTOMER' && unreturned > 0n
            && <p id={`${id}-excess`} className="hint mb-0">{t('includesExcess', { amount: taka(minorMoney(unreturned)) })}</p>}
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

/**
 * The record dialog (Ticket 36 plan 8.2): the approval it records, the Amount (prefilled with the approval, at most it and
 * at least `minApproval`), the Date the money was handed back (Asia/Dhaka: from the day the cash was collected to today), a
 * required Reference and a Note that is required once the amount is below the approval (the rest of the approval then
 * closes). One primary whose label carries the amount, disabled until every field is valid. A failure other than `409` and
 * `404` keeps the dialog and its inputs (A8).
 */
function RecordDialog({ order, approved, username, returnFocus, onStart, onClose }: {
  order: Order; approved: RefundEntry; username: string; returnFocus: () => void; onStart: () => void;
  onClose: (outcome?: RefundOutcome) => void;
}) {
  const t = useTranslations('staffOrders.refund');
  const errors = useTranslations('errors');
  const staff = useTranslations('staffOrders');
  const currency = useTranslations('storefront')('currency');
  const locale = useLocale() as Locale;
  const { authenticatedFetch } = useSession();
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const { payment } = order;
  const taka = (amount: string) => formatTaka(amount, currency, locale);
  const total = approved.approvedAmount as string;
  const floor = payment.minApproval ?? '0.01';
  const [today] = useState(() => dhakaDateValue(new Date()));
  const collectedAt = payment.collections.find((entry) => entry.voidedAt === null)?.collectedAt;
  const earliest = collectedAt ? dhakaDateValue(collectedAt) : undefined;
  // A browser clock behind the collection day must not leave an empty range; the server judges the real date.
  const latest = earliest !== undefined && earliest > today ? earliest : today;
  const [amount, setAmount] = useState(total);
  const [date, setDate] = useState(latest);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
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
  // A kept failure returns focus to the amount once the disabled controls are enabled again.
  useEffect(() => { if (!busy && failure) amountInput.current?.focus(); }, [failure, busy]);

  function close() {
    if (!flight.current) onClose();
  }

  // The amount is a typed numeric field: Bengali digits stand for the Latin digits they show.
  const latinAmount = latinDigits(amount);
  const amountProblem = refundRecordProblem(latinAmount, floor, total, note);
  const exact = collectionAmountMinor(latinAmount);
  const amountTyped = amount !== '' && amountProblem !== null && amountProblem !== 'noteRequired';
  const below = amountProblem === null || amountProblem === 'noteRequired' ? (exact as bigint) < moneyMinor(total) : false;
  const floorMinor = moneyMinor(floor);
  const dateValid = isCalendarDate(date) && date <= latest && (earliest === undefined || date >= earliest);
  const referenceFound = referenceProblem(reference);
  const referenceError = referenceFound === 'tooLong' || referenceFound === 'control' ? referenceFound : null;
  const noteFound = javaStrip(note) === '' ? null : noteProblem(note);
  const noteError = noteFound === 'tooLong' || noteFound === 'control' ? noteFound : null;
  const recordable = (amountProblem === null) && dateValid && referenceFound === null && noteError === null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current || !recordable) return;
    const record: RefundRecordBody = {
      amount: minorMoney(exact as bigint), refundedOn: date, reference: javaStrip(reference),
      note: javaStrip(note) === '' ? null : javaStrip(note),
    };
    flight.current = true;
    setBusy(true);
    setFailure(null);
    onStart();
    let sent: Sent;
    try {
      const session = { authenticatedFetch };
      sent = await send(session, order, recordRefund(session, order.id, order.version, record), 'refundRecorded',
        (reloaded) => recordWentThrough(reloaded, approved.id, record, username), 'refundRecordWentThrough');
    } finally {
      flight.current = false;
      setBusy(false);
    }
    if ('keep' in sent) {
      setFailure(sent.keep === 'badRequest' ? t('record.badRequest') : errors(sent.keep));
      return;
    }
    onClose(sent.outcome);
  }

  const upTo = `${id}-upto`;
  const amountHint = floorMinor > 1n && floorMinor < moneyMinor(total) ? 'atLeast' : floorMinor > 1n ? 'full' : null;
  const join = (...ids: (string | false | null | undefined)[]) => ids.filter(Boolean).join(' ') || undefined;
  const label = amountProblem === null || amountProblem === 'noteRequired'
    ? t('record.primary', { amount: taka(minorMoney(exact as bigint)) }) : t('record.primaryPlain');
  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}
    onKeyDown={trapFocus} onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the record in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    {/* A record is final: Enter in a text or date field (a scanner's trailing Enter, say) must not save it; Enter on the
        focused primary still does. */}
    <form className="stack" noValidate onSubmit={(event) => void submit(event)}
      onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault(); }}>
      <h2 id={`${id}-title`}>{t('record.dialogTitle')}</h2>
      <p id={`${id}-body`} className="mb-0">{t('record.summary', { amount: taka(total),
        actor: approved.decidedBy ?? staff('formerStaff'), time: formatDateTime(approved.decidedAt as string, locale) })}</p>
      <div className="field">
        <label htmlFor={`${id}-amount`}>{t('amountLabel')}</label>
        <input ref={amountInput} id={`${id}-amount`} className="input" type="text" inputMode="decimal" autoComplete="off"
          value={amount} disabled={busy} aria-invalid={amountTyped ? true : undefined}
          aria-describedby={join(upTo, amountHint && `${id}-floor`, below && `${id}-rest`, amountTyped && `${id}-amount-error`)}
          {...digitHandlers((next) => { setAmount(next); setFailure(null); })} />
        <p id={upTo} className="hint mb-0">{t('upTo', { amount: taka(total) })}</p>
        {amountHint && <p id={`${id}-floor`} className="hint mb-0">
          {amountHint === 'atLeast' ? t('atLeast', { amount: taka(floor) }) : t('record.recordFull', { amount: taka(total) })}</p>}
        {amountTyped && <p id={`${id}-amount-error`} role="alert" className="field-error mb-0">
          {amountProblem === 'invalid' ? t('amountInvalid')
            : amountProblem === 'belowFloor' ? t('amountBelow', { amount: taka(floor) }) : t('amountAbove', { amount: taka(total) })}</p>}
      </div>
      <div className="field">
        <label htmlFor={`${id}-date`}>{t('record.dateLabel')}</label>
        <input id={`${id}-date`} className="input" type="date" value={date} min={earliest} max={latest} disabled={busy}
          aria-invalid={dateValid ? undefined : true} aria-describedby={dateValid ? undefined : `${id}-date-error`}
          onChange={(event) => { setDate(event.target.value); setFailure(null); }} />
        {!dateValid && <p id={`${id}-date-error`} role="alert" className="field-error mb-0">
          {earliest === latest ? t('record.dateOnly', { date: formatDate(latest, locale) })
            : earliest === undefined ? t('record.dateUpTo', { date: formatDate(latest, locale) })
              : t('record.dateInvalid', { from: formatDate(earliest, locale), to: formatDate(latest, locale) })}</p>}
      </div>
      <div className="field">
        <label htmlFor={`${id}-reference`}>{t('record.referenceLabel')}</label>
        {/* No maxLength: a pasted reference is audit evidence, so an overlong one shows the alert rather than being cut. */}
        <input id={`${id}-reference`} className="input" type="text" autoComplete="off"
          value={reference} disabled={busy} aria-required="true"
          aria-invalid={referenceError ? true : undefined}
          aria-describedby={join(`${id}-reference-hint`, referenceError && `${id}-reference-error`)}
          onChange={(event) => { setReference(event.target.value); setFailure(null); }} />
        <p id={`${id}-reference-hint`} className="hint mb-0">{t('record.referenceHint')}</p>
        {referenceError && <p id={`${id}-reference-error`} role="alert" className="field-error mb-0">
          {t(`record.referenceInvalid.${referenceError}`)}</p>}
      </div>
      <div className="field">
        <label htmlFor={`${id}-note`}>{below ? t('record.noteRequired') : t('record.noteOptional')}</label>
        <textarea id={`${id}-note`} className="input review-reason" rows={3} maxLength={noteMaxLength} value={note} disabled={busy}
          aria-required={below ? true : undefined} aria-invalid={noteError ? true : undefined}
          aria-describedby={join(below && `${id}-rest`, `${id}-note-hint`, noteError && `${id}-note-error`)}
          onChange={(event) => { setNote(event.target.value); setFailure(null); }} />
        {below && <p id={`${id}-rest`} className="hint mb-0">
          {t('record.restCloses', { amount: taka(minorMoney(moneyMinor(total) - (exact as bigint))) })}</p>}
        <p id={`${id}-note-hint`} className="hint mb-0">{below ? t('record.noteHintRequired') : t('record.noteHint')}</p>
        {noteError && <p id={`${id}-note-error`} role="alert" className="field-error mb-0">{t(`record.noteInvalid.${noteError}`)}</p>}
      </div>
      <p className="hint mb-0">{t('record.final')}</p>
      {failure && <p role="alert" className="field-error mb-0">{failure}</p>}
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('close')}</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !recordable}>{label}</button>
      </div>
    </form>
  </dialog>;
}
