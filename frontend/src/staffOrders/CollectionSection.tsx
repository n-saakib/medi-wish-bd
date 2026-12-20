'use client';

import { type FormEvent, type ReactNode, type RefObject, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { dhakaInputValue, formatDateTime, instantFromDhakaInput } from '../lib/dateTime';
import { digitHandlers, latinDigits } from '../lib/digits';
import { javaStrip, noteMaxLength, noteProblem } from '../lib/noteText';
import {
  collectionAmountMinor, collectionNoteProblem, loadStaffOrderDetail, minorMoney, moneyMinor, recordCollection,
  voidCollection, type StaffOrderDetail, type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { trapFocus } from '../shell/trapFocus';

/** What a collection command left to say on the detail page: its success, or the reload's "went through" and "stale". */
export type CollectionNotice = 'collectionRecorded' | 'collectionVoided' | 'stale' | 'dispatchWentThrough';
/**
 * A finished collection command: the detail to show and the notice to tell, or the failure of the reload after a `409`
 * (shown on the page with **Try again**, as for a delivery command). Any other failure never gets here; the dialog keeps it.
 */
export type CollectionOutcome = { order?: StaffOrderDetailResult; notice?: CollectionNotice; failure?: ErrorMessageKey };
type Order = Pick<StaffOrderDetail, 'id' | 'version' | 'trackingNumber' | 'status' | 'history' | 'payment'>;
type Command = { kind: 'record'; amount: string; collectedAt: string; note: string | null } | { kind: 'void'; reason: string };
/** A command's end: the outcome that closes the dialog, or `keep` (a `400` or another failure) that leaves it open. */
type Sent = { outcome: CollectionOutcome } | { keep: 'badRequest' | ErrorMessageKey };
type Session = Parameters<typeof loadStaffOrderDetail>[0];

/** Whether `reason` may hide a committed command: no answer, an unreadable answer or a server failure (C9). */
/** How far ahead of this browser's clock a time may be before it is refused as future; the server has the final say. */
const CLOCK_TOLERANCE_MS = 5 * 60_000;

function uncertain(reason: unknown): boolean {
  return !(reason instanceof ApiError) || reason.status === 0 || reason.code === 'INVALID_RESPONSE' || reason.status >= 500;
}

/**
 * Whether the reloaded `order` shows this user's `command` (C9): a record by an active entry of this user, a void by no
 * active entry and a newest (last, in version order) voided entry of this user. Only called for a version that moved on.
 */
function wentThrough(order: StaffOrderDetail, command: Command, username: string): boolean {
  const entries = order.payment.collections;
  if (command.kind === 'record') return entries.find((entry) => entry.voidedAt === null)?.actor === username;
  if (entries.some((entry) => entry.voidedAt === null)) return false;
  // Entries come in version order (oldest first), so the last voided entry is the newest void.
  return entries.findLast((entry) => entry.voidedAt !== null)?.voidedBy === username;
}

/**
 * Sends one collection command (C9). `200` is the outcome. A `404` is not found; a `409` always closes the dialog and
 * reloads: stale, or the reload's failure for the page; a `400` and any other certain failure keep the dialog. An
 * uncertain failure reloads once: an unchanged version (or a failed reload) keeps the failure, this user's command went
 * through, and anything else is stale.
 */
async function sendCommand(session: Session, order: Order, command: Command, username: string): Promise<Sent> {
  try {
    const answered = command.kind === 'record'
      ? await recordCollection(session, order.id, order.version, command)
      : await voidCollection(session, order.id, order.version, command.reason);
    return { outcome: { order: { kind: 'found', order: answered },
      notice: command.kind === 'record' ? 'collectionRecorded' : 'collectionVoided' } };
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
        notice: wentThrough(reloaded.order, command, username) ? 'dispatchWentThrough' : 'stale' } };
    } catch (reloadFailure) {
      return stale ? { outcome: { failure: errorMessageKey(reloadFailure) } } : { keep: errorMessageKey(failure) };
    }
  }
}

type ActionProps = {
  order: Order;
  /** The signed-in username: a lost answer whose reload shows this user's entry went through. */
  username: string;
  /** Called when a command starts, so the page clears its last notice and the next outcome is announced again. */
  onStart: () => void;
  /** Called once a command has finished; the dialog has closed by then. */
  onOutcome: (outcome: CollectionOutcome) => void;
};

/**
 * Ticket 42 (§8.1, D22): the page's primary **Record cash collected** on a Delivered Order whose cash is not recorded.
 * Its dialog asks for the amount, the time and an optional note; the delivery status never changes.
 */
export function RecordCollectionAction({ order, username, onStart, onOutcome }: ActionProps) {
  const t = useTranslations('collection');
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const decided = useRef(false);
  const returnFocus = useCallback(() => { if (!decided.current) button.current?.focus(); }, []);
  return <>
    <button ref={button} type="button" className="btn btn-primary" onClick={() => { decided.current = false; setOpen(true); }}>{t('record')}</button>
    {open && <RecordDialog order={order} username={username} returnFocus={returnFocus} onStart={onStart}
      onClose={(outcome) => { decided.current = outcome !== undefined; setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </>;
}

/**
 * Ticket 42 (§8.1, D22): the Payment disclosure. The summary carries the state chip; inside are the figures, the active
 * collection with its note, the voided ones under **Earlier records**, and **Void collection** while one is active (not
 * while `locked`, a page reload in flight).
 */
export function PaymentDetails({ order, username, locked, onStart, onOutcome }: ActionProps & { locked: boolean }) {
  const t = useTranslations('collection');
  const o = useTranslations('staffOrders');
  const currency = useTranslations('storefront')('currency');
  const locale = useLocale() as Locale;
  const taka = (amount: string) => formatTaka(amount, currency, locale);
  const { payment } = order;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const decided = useRef(false);
  const returnFocus = useCallback(() => { if (!decided.current) button.current?.focus(); }, []);
  const active = payment.collections.find((entry) => entry.voidedAt === null);
  const voided = payment.collections.filter((entry) => entry.voidedAt !== null);
  const collected = moneyMinor(payment.collected);
  const payable = moneyMinor(payment.payable);
  // Ticket 35 (8.2): an approved refund, or any completed refund, ties the cash, so it can't be voided. Ticket 36: a recorded
  // refund names itself, and wins when both apply.
  const refundedCash = moneyMinor(payment.refunded) > 0n;
  const blocked = payment.refunds.some((entry) => entry.state === 'APPROVED') || refundedCash;
  const actor = (name: string | null) => name ?? o('formerStaff');
  return <>
    <details className="card card-pad order-more">
      <summary className="strong">{o('payment')}{' '}
        <span className={payment.state === 'COLLECTED' ? 'chip chip-success' : 'chip chip-warn'}>
          {o(`paymentState.${payment.state}`)}</span></summary>
      <dl className="dl mt-16">
        <dt>{t('orderTotal')}</dt><dd>{taka(payment.payable)}</dd>
        <dt>{t('collected')}</dt><dd>{taka(payment.collected)}</dd>
        {moneyMinor(payment.excess) > 0n && <><dt>{t('more')}</dt><dd>{taka(payment.excess)}</dd></>}
        {active && collected < payable && <><dt>{t('less')}</dt><dd>{taka(minorMoney(payable - collected))}</dd></>}
      </dl>
      {active && <div className="mt-16">
        <p className="mb-0">{t('entry', { amount: taka(active.amount), collectedAt: formatDateTime(active.collectedAt, locale),
          actor: actor(active.actor), recordedAt: formatDateTime(active.recordedAt, locale) })}</p>
        {active.note !== null && <p className="meta mb-0">{t('entryNote', { note: active.note })}</p>}
      </div>}
      {voided.length > 0 && <details className="mt-16">
        <summary>{t('earlierRecords')}</summary>
        <ul className="small mt-16">
          {voided.map((entry, index) => <li key={index}>{t('voidedEntry', { voidedAt: formatDateTime(entry.voidedAt as string, locale),
            voidedBy: actor(entry.voidedBy), reason: entry.voidReason as string })}</li>)}
        </ul>
      </details>}
      {active && !locked && (blocked
        ? <p className="small muted mb-0 mt-16">{t(refundedCash ? 'voidUnavailableRefunded' : 'voidUnavailable')}</p>
        : <button ref={button} type="button" className="btn btn-secondary mt-16"
          onClick={() => { decided.current = false; setOpen(true); }}>{t('voidCollection')}</button>)}
    </details>
    {open && <VoidDialog order={order} username={username} returnFocus={returnFocus} onStart={onStart}
      onClose={(outcome) => { decided.current = outcome !== undefined; setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </>;
}

/**
 * The modal both dialogs share: a titled form with `noValidate` (inline alerts, no native bubbles), **Back** and one
 * submit. Escape and **Back** are ignored while a command is in flight (`flight`), so its answer is never dropped; closing
 * calls `returnFocus`, which the opener skips after an outcome so the page places focus itself.
 */
function Frame({ title, body, submit, danger, busy, flight, returnFocus, onClose, onSubmit, children }: {
  title: string; body: string; submit: string; danger?: boolean; busy: boolean; flight: RefObject<boolean>;
  returnFocus: () => void; onClose: () => void; onSubmit: () => void; children: ReactNode;
}) {
  const t = useTranslations('collection');
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      returnFocus();
    };
  }, [returnFocus]);
  function close() {
    if (!flight.current) onClose();
  }
  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}
    onKeyDown={trapFocus} onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the command in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    <form className="stack" noValidate onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); onSubmit(); }}>
      <h2 id={`${id}-title`}>{title}</h2>
      <p id={`${id}-body`} className="mb-0">{body}</p>
      {children}
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('back')}</button>
        <button type="submit" className={danger ? 'btn btn-danger' : 'btn btn-primary'} disabled={busy}>{submit}</button>
      </div>
    </form>
  </dialog>;
}

type DialogProps = {
  order: Order; username: string; returnFocus: () => void; onStart: () => void; onClose: (outcome?: CollectionOutcome) => void;
};
type RecordProblems = { amount?: true; time?: 'invalid' | 'future' | 'beforePickup'; note?: 'required' | 'tooLong' | 'control' };

/**
 * The record dialog (§8.1, D23, OD5): the amount (prefilled with the Order total), the time (Asia/Dhaka, prefilled with the
 * Delivered minute, bounded by the first pickup and now) and a note that is required while the amount differs from the
 * total. Nothing is sent until every field passes; a failure other than `409` and `404` keeps the dialog and its inputs.
 */
function RecordDialog({ order, username, returnFocus, onStart, onClose }: DialogProps) {
  const t = useTranslations('collection');
  const note = useTranslations('collection.noteInvalid');
  const errors = useTranslations('errors');
  const currency = useTranslations('storefront')('currency');
  const locale = useLocale() as Locale;
  const { authenticatedFetch } = useSession();
  const id = useId();
  const flight = useRef(false);
  const fields = useRef<{ amount: HTMLInputElement | null; time: HTMLInputElement | null; note: HTMLTextAreaElement | null }>(
    { amount: null, time: null, note: null });
  const { payable } = order.payment;
  const delivered = order.history.findLast((entry) => entry.status === 'DELIVERED');
  const pickup = order.history.find((entry) => entry.status === 'OUT_FOR_DELIVERY');
  const [min] = useState(() => (pickup ? dhakaInputValue(pickup.at) : undefined));
  const [max] = useState(() => dhakaInputValue(Date.now() + CLOCK_TOLERANCE_MS));
  const [amount, setAmount] = useState(payable);
  const [at, setAt] = useState(() => dhakaInputValue(delivered?.at ?? Date.now()));
  const [text, setText] = useState('');
  const [problems, setProblems] = useState<RecordProblems>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A kept failure returns focus to the amount once the disabled submit is enabled again.
  useEffect(() => { if (failure && !busy) fields.current.amount?.focus(); }, [failure, busy]);

  // The amount is a typed numeric field: Bengali digits stand for the Latin digits they show.
  const latinAmount = latinDigits(amount);
  const minor = collectionAmountMinor(latinAmount);
  const payableMinor = moneyMinor(payable);
  const differs = minor !== null && minor !== payableMinor;
  const taka = (money: bigint) => formatTaka(minorMoney(money), currency, locale);
  const hint = differs ? t(minor > payableMinor ? 'hintMore' : 'hintLess',
    { difference: taka(minor > payableMinor ? minor - payableMinor : payableMinor - minor) }) : '';
  const amountError = `${id}-amount-error`;
  const timeError = `${id}-time-error`;
  const noteError = `${id}-note-error`;
  const join = (...ids: (string | false | undefined)[]) => ids.filter(Boolean).join(' ') || undefined;

  async function submit() {
    if (flight.current) return;
    const instant = instantFromDhakaInput(at);
    const found: RecordProblems = {};
    if (minor === null) found.amount = true;
    if (instant === null) found.time = 'invalid';
    else if (Date.parse(instant) > Date.now() + CLOCK_TOLERANCE_MS) found.time = 'future';
    else if (min !== undefined && at < min) found.time = 'beforePickup';
    const noteFound = collectionNoteProblem(latinAmount, payable, text);
    if (noteFound) found.note = noteFound;
    setProblems(found);
    setFailure(null);
    if (minor === null || instant === null || found.time || found.note) {
      (found.amount ? fields.current.amount : found.time ? fields.current.time : fields.current.note)?.focus();
      return;
    }
    flight.current = true;
    setBusy(true);
    onStart();
    let sent: Sent;
    try {
      const stripped = javaStrip(text);
      sent = await sendCommand({ authenticatedFetch }, order,
        { kind: 'record', amount: latinAmount, collectedAt: instant, note: stripped === '' ? null : stripped }, username);
    } finally {
      flight.current = false;
      setBusy(false);
    }
    if ('keep' in sent) {
      setFailure(sent.keep === 'badRequest' ? t('badRequest') : errors(sent.keep));
      return;
    }
    onClose(sent.outcome);
  }

  const timeProblem = problems.time && (problems.time === 'future' ? t('futureError')
    : problems.time === 'beforePickup' ? t('beforePickupError') : t('timeError'));
  return <Frame title={t('record')} body={t('recordBody', { trackingNumber: order.trackingNumber })} submit={t('submit')}
    busy={busy} flight={flight} returnFocus={returnFocus} onClose={() => onClose()}
    onSubmit={() => void submit()}>
    <div className="field">
      <label htmlFor={`${id}-amount`}>{t('amountLabel')}</label>
      <input ref={(element) => { fields.current.amount = element; }} id={`${id}-amount`} className="input" type="text"
        inputMode="decimal" autoComplete="off" value={amount} aria-invalid={problems.amount ? true : undefined}
        aria-describedby={join(problems.amount && amountError, hint && `${id}-hint`)}
        {...digitHandlers((next) => { setAmount(next); setProblems((value) => ({ ...value, amount: undefined, note: undefined })); })} />
      {problems.amount && <p id={amountError} role="alert" className="field-error mb-0">{t('amountError')}</p>}
      {hint && <p id={`${id}-hint`} className="hint mb-0">{hint}</p>}
    </div>
    <div className="field">
      <label htmlFor={`${id}-time`}>{t('receivedAtLabel')}</label>
      <input ref={(element) => { fields.current.time = element; }} id={`${id}-time`} className="input" type="datetime-local"
        step={60} min={min} max={max} value={at} aria-invalid={problems.time ? true : undefined}
        aria-describedby={join(`${id}-time-hint`, problems.time && timeError)}
        onChange={(event) => { setAt(event.target.value); setProblems((value) => ({ ...value, time: undefined })); }} />
      <p id={`${id}-time-hint`} className="hint mb-0">{t('timeHint')}</p>
      {timeProblem && <p id={timeError} role="alert" className="field-error mb-0">{timeProblem}</p>}
    </div>
    <div className="field">
      <label htmlFor={`${id}-note`}>{differs ? t('noteRequired') : t('noteOptional')}</label>
      <textarea ref={(element) => { fields.current.note = element; }} id={`${id}-note`} className="input review-reason" rows={3}
        maxLength={noteMaxLength} value={text} aria-required={differs ? true : undefined}
        aria-invalid={problems.note ? true : undefined} aria-describedby={join(problems.note && noteError)}
        onChange={(event) => { setText(event.target.value); setProblems((value) => ({ ...value, note: undefined })); }} />
      {problems.note && <p id={noteError} role="alert" className="field-error mb-0">
        {problems.note === 'required' ? t('noteError') : note(problems.note)}</p>}
    </div>
    {failure && <p role="alert" className="field-error mb-0">{failure}</p>}
  </Frame>;
}

/** The void dialog (§8.1): a required reason, checked as the server checks it; a failure keeps the dialog and the reason. */
function VoidDialog({ order, username, returnFocus, onStart, onClose }: DialogProps) {
  const t = useTranslations('collection');
  const reasonCopy = useTranslations('collection.reasonInvalid');
  const errors = useTranslations('errors');
  const { authenticatedFetch } = useSession();
  const id = useId();
  const flight = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<'required' | 'tooLong' | 'control' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A kept failure returns focus to the reason once the disabled submit is enabled again.
  useEffect(() => { if (failure && !busy) field.current?.focus(); }, [failure, busy]);

  async function submit() {
    if (flight.current) return;
    const found = noteProblem(reason);
    setProblem(found);
    setFailure(null);
    if (found) {
      field.current?.focus();
      return;
    }
    flight.current = true;
    setBusy(true);
    onStart();
    let sent: Sent;
    try {
      sent = await sendCommand({ authenticatedFetch }, order, { kind: 'void', reason: javaStrip(reason) }, username);
    } finally {
      flight.current = false;
      setBusy(false);
    }
    if ('keep' in sent) {
      setFailure(sent.keep === 'badRequest' ? t('voidBadRequest') : errors(sent.keep));
      return;
    }
    onClose(sent.outcome);
  }

  const errorId = `${id}-reason-error`;
  return <Frame title={t('voidTitle')} body={t('voidBody')} submit={t('voidCollection')} danger busy={busy} flight={flight}
    returnFocus={returnFocus} onClose={() => onClose()} onSubmit={() => void submit()}>
    <div className="field">
      <label htmlFor={`${id}-reason`}>{t('reasonLabel')}</label>
      <textarea ref={field} id={`${id}-reason`} className="input review-reason" rows={3} maxLength={noteMaxLength}
        value={reason} aria-required="true" aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? errorId : undefined}
        onChange={(event) => { setReason(event.target.value); setProblem(null); }} />
      {problem && <p id={errorId} role="alert" className="field-error mb-0">{reasonCopy(problem)}</p>}
    </div>
    {failure && <p role="alert" className="field-error mb-0">{failure}</p>}
  </Frame>;
}
