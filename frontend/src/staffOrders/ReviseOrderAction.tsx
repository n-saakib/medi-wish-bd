'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { digitHandlers, latinDigits } from '../lib/digits';
import { isUnknownOutcome } from '../lib/checkout';
import { javaStrip, noteMaxLength, noteProblem } from '../lib/noteText';
import {
  loadStaffOrderDetail, minorMoney, moneyMinor, reviseStaffOrder, type RevisionChange, type StaffOrderDetail,
  type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { Icon } from '../shell/Icon';
import { trapFocus } from '../shell/trapFocus';

/** What a revision left to say on the detail page. */
export type ReviseNotice = 'revised' | 'stale' | 'reviseWentThrough';
/** A finished revision: the detail to show, and a notice or a failure (whose **Try again** only reloads). */
export type ReviseOutcome = { order?: StaffOrderDetailResult; notice?: ReviseNotice; failure?: ErrorMessageKey };

type Props = {
  order: Pick<StaffOrderDetail, 'id' | 'version' | 'revision' | 'review' | 'lines' | 'summary'>;
  /** The signed-in username: a lost answer whose reload shows this user's revision went through. */
  username: string;
  /** Called when the revision is sent, so the page clears its last notice or failure. */
  onStart: () => void;
  /** Called once the revision has finished; the dialog has closed by then. */
  onOutcome: (outcome: ReviseOutcome) => void;
};

/**
 * Ticket 39 §10.1: the secondary **Reduce or remove** header action of a staff Order detail and its dialog, which lowers
 * quantities (0 removes a line) with the customer's agreement note. The outcome goes to the parent, which shows the
 * returned or reloaded detail; a dismissal returns focus to the button.
 */
export function ReviseOrderAction({ order, username, onStart, onOutcome }: Props) {
  const t = useTranslations('staffOrders.revise');
  const { authenticatedFetch } = useSession();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => button.current?.focus(), []);

  /**
   * Sends one revision. `200` shows the answer. A `409` (every refusal, D3) or an uncertain failure reloads once: a
   * revision newer than the page's by this user with the sent note and changes (another may follow it) went through, an unchanged Order after an uncertain failure
   * keeps the failure, and anything else is stale. A `404` is not found; a `400` is answered inside the dialog
   * (`'invalid'`); other refusals keep the page and show the failure.
   */
  async function send(changes: RevisionChange[], note: string): Promise<ReviseOutcome | 'invalid'> {
    onStart();
    try {
      const answered = await reviseStaffOrder({ authenticatedFetch }, order.id, order.version, changes, note);
      return { order: { kind: 'found', order: answered }, notice: 'revised' };
    } catch (failure) {
      const stale = failure instanceof ApiError && failure.code === 'STALE_UPDATE';
      if (failure instanceof ApiError && failure.status === 404) return { order: { kind: 'notFound' } };
      if (failure instanceof ApiError && failure.status === 400) return 'invalid';
      if (!stale && !isUnknownOutcome(failure)) return { failure: errorMessageKey(failure) };
      try {
        const reloaded = await loadStaffOrderDetail({ authenticatedFetch }, order.id);
        if (reloaded.kind === 'notFound') return { order: reloaded, ...(stale ? { notice: 'stale' } : {}) };
        // Entry `i` is revision `i + 2`, so the entries newer than the page's revision start at `order.revision - 1`.
        const mine = reloaded.order.revisions.slice(order.revision - 1).some((entry) => entry.actor === username
          && entry.note === note && entry.changes.length === changes.length
          && changes.every((sent) => entry.changes.some((change) => change.line === sent.line && change.to === sent.quantity)));
        if (mine) return { order: reloaded, notice: 'reviseWentThrough' };
        if (!stale && reloaded.order.version === order.version) return { order: reloaded, failure: errorMessageKey(failure) };
        return { order: reloaded, notice: 'stale' };
      } catch (reloadFailure) {
        return { failure: errorMessageKey(stale ? reloadFailure : failure) };
      }
    }
  }

  return <>
    <button ref={button} type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>{t('button')}</button>
    {open && <ReviseDialog order={order} returnFocus={returnFocus} send={send}
      onClose={(outcome) => { setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </>;
}

/** A typed quantity (surrounding spaces ignored, as in the cart) as a whole number, or NaN for anything the server would refuse. */
const typedQuantity = (text: string) => {
  const trimmed = text.trim();
  return /^[0-9]{1,2}$/.test(trimmed) ? Number(trimmed) : Number.NaN;
};

/**
 * The revision dialog: one numeric text input per line that still has units (0 to the current quantity, default the current
 * quantity) and the required agreement note. Only lowered lines are sent. The note has no `maxLength`: the counter shows
 * an overflow (e.g. 501/500) and the check refuses it, in UTF-16 code units after Java's strip, as the server does.
 */
function ReviseDialog({ order, returnFocus, send, onClose }: {
  order: Props['order']; returnFocus: () => void; send: (changes: RevisionChange[], note: string) => Promise<ReviseOutcome | 'invalid'>;
  onClose: (outcome?: ReviseOutcome) => void;
}) {
  const t = useTranslations('staffOrders.revise');
  const currency = useTranslations('storefront')('currency');
  const locale = useLocale() as Locale;
  const format = useFormatter();
  const taka = (amount: string) => formatTaka(amount, currency, locale);
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const firstQuantity = useRef<HTMLInputElement>(null);
  const flight = useRef(false);
  // Set when an outcome closes the dialog: the parent places focus, so the cleanup does not return it.
  const decided = useRef(false);
  const open = order.lines.filter((line) => line.quantity > 0);
  const [typed, setTyped] = useState<Record<number, string>>(
    () => Object.fromEntries(open.map((line) => [line.line, String(line.quantity)])));
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Start on the first quantity, not the Close button the modal would otherwise focus.
    firstQuantity.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      if (!decided.current) returnFocus();
    };
  }, [returnFocus]);
  // Focus the first quantity after a refusal, once the fields are enabled again.
  useEffect(() => { if (refused && !busy) firstQuantity.current?.focus(); }, [refused, busy]);

  /** Ignored while a command is in flight, so its answer is never dropped. */
  function close() {
    if (!flight.current) onClose();
  }

  const rows = open.map((line) => {
    const value = typedQuantity(latinDigits(typed[line.line] ?? ''));
    return { line, value, valid: value <= line.quantity };
  });
  const invalidQuantity = rows.some((row) => !row.valid);
  const lowered = rows.filter((row) => row.valid && row.value < row.line.quantity);
  const removesAll = !invalidQuantity && rows.every((row) => row.value === 0);
  const noteError = noteProblem(note);
  const canSave = !busy && !invalidQuantity && lowered.length > 0 && !removesAll && noteError === null;
  const newTotal = !invalidQuantity && lowered.length > 0 && !removesAll
    ? minorMoney(rows.reduce((sum, row) => sum + moneyMinor(row.line.unitPrice) * BigInt(row.value), 0n)
      + moneyMinor(order.summary.deliveryFee)) : null;
  const reviewAgain = newTotal !== null && order.review !== 'NOT_REQUIRED' && lowered.some((row) => row.line.requiresReview);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current || !canSave) return;
    flight.current = true;
    setRefused(false);
    setBusy(true);
    let outcome: ReviseOutcome | 'invalid';
    try {
      outcome = await send(lowered.map((row) => ({ line: row.line.line, quantity: row.value })), javaStrip(note));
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
  const quantityErrorId = `${id}-quantity-error`;
  const noteErrorId = `${id}-note-error`;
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
      <div className="row-between">
        <h2 id={`${id}-title`} className="mb-0">{t('title')}</h2>
        <button type="button" className="icon-btn" aria-label={t('close')} disabled={busy} onClick={close}>
          <Icon name="x" /></button>
      </div>
      <p id={`${id}-body`} className="small muted mb-0">{t('intro')}</p>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>{t('product')}</th><th className="num">{t('now')}</th><th className="num">{t('newQuantity')}</th></tr></thead>
          <tbody>
            {rows.map(({ line, valid }, index) => <tr key={line.line}>
              <td>{line.name}</td>
              <td className="num">{format.number(line.quantity, { useGrouping: false })}</td>
              <td className="num">
                <input ref={index === 0 ? firstQuantity : undefined} type="text" inputMode="numeric" autoComplete="off" className="input revise-quantity"
                  aria-label={t('newQuantityLabel', { product: line.name })} value={typed[line.line]} disabled={busy}
                  aria-invalid={valid ? undefined : true} aria-describedby={valid ? undefined : quantityErrorId}
                  {...digitHandlers((next) => { setTyped({ ...typed, [line.line]: next }); setRefused(false); })} />
              </td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {invalidQuantity && <p id={quantityErrorId} role="alert" className="field-error mb-0">{t('quantityInvalid')}</p>}
      <div className="field">
        <label htmlFor={`${id}-note`}>{t('noteLabel')}</label>
        <textarea id={`${id}-note`} className="input review-reason" rows={3} value={note} disabled={busy}
          placeholder={t('notePlaceholder')} aria-invalid={touched && noteError ? true : undefined}
          aria-describedby={[touched && noteError ? noteErrorId : '', `${id}-count`].filter(Boolean).join(' ')}
          onBlur={() => setTouched(true)} onChange={(event) => { setNote(event.target.value); setRefused(false); }} />
        <p id={`${id}-count`} className={units > noteMaxLength ? 'hint mb-0 field-error' : 'hint mb-0'}>
          {t('noteCount', { count: units })}</p>
        {touched && noteError && <p id={noteErrorId} role="alert" className="field-error mb-0">
          {t(`noteInvalid.${noteError}`)}</p>}
      </div>
      {/* Mounted with the dialog, so a change of total is a text change in a live region screen readers already track. */}
      <div role="status" className={newTotal !== null || removesAll ? 'panel-tint small stack-s' : undefined}>
        {newTotal !== null && <p className="mb-0">{t('newTotal', { total: taka(newTotal), was: taka(order.summary.total) })}</p>}
        {reviewAgain && <p className="mb-0">{t('reviewAgain')}</p>}
        {removesAll && <p className="mb-0">{t('removeAll')}</p>}
      </div>
      {refused && <p role="alert" className="field-error mb-0">{t('checkInput')}</p>}
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('keep')}</button>
        <button type="submit" className="btn btn-primary" disabled={!canSave} aria-busy={busy || undefined}>
          {t('save', { revision: order.revision + 1 })}</button>
      </div>
    </form>
  </dialog>;
}
