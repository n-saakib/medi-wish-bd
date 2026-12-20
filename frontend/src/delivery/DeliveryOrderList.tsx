'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { formatDateTime } from '../lib/dateTime';
import {
  deliveryStatuses, loadDeliveryOrders, pickUpDeliveryOrder, recordDelivered, recordFailedAttempt, type DeliveryOrder,
  type DeliveryOrderPage, type DeliveryStatus,
} from '../lib/deliveryOrders';
import { isDeliveryRole, type SessionClient } from '../lib/session';
import { Alert } from '../shell/Alert';
import { FailedAttemptDialog } from '../shell/FailedAttemptDialog';
import { Icon } from '../shell/Icon';
import { trapFocus } from '../shell/trapFocus';
import { usePagerFocus } from '../shell/usePagerFocus';

/** An outcome as the page announces it (§8); the first three are successes. */
type Message = 'done' | 'delivered' | 'failedRecorded' | 'changed' | 'notAssigned' | 'alreadyUpdated';
const successes: readonly Message[] = ['done', 'delivered', 'failedRecorded'];
/** The commands a card can start: Ticket 40's pickup and Ticket 41's two outcomes. */
type Action = { kind: 'pickup' | 'delivered' | 'failed'; item: DeliveryOrder };
/** After a lost answer, at most this many To deliver pages are read to find the Order (20 per page). */
const maxOutPages = 5;

/**
 * `/delivery` (Ticket 40 §8): the signed-in DeliveryPerson's own assignments, on two tabs, with **Picked up** on a Ready
 * Order whose pickup is allowed. A session change starts the list again; a lower role is sent to its own area.
 */
export function DeliveryOrderList() {
  const session = useSession();
  const t = useTranslations('delivery');
  useSessionRedirect('delivery');
  if (!session.profile || !isDeliveryRole(session.profile.role) || session.signingOut) {
    return session.restoring ? <p role="status" className="muted">{t('loading')}</p> : null;
  }
  return <Deliveries key={session.generation} />;
}

/** Whether `reason` may hide a committed pickup: no answer, an unreadable answer or a server failure. */
function uncertain(reason: unknown): boolean {
  return !(reason instanceof ApiError) || reason.status === 0 || reason.code === 'INVALID_RESPONSE' || reason.status >= 500;
}

/**
 * Where the Order `orderId` is among the first To deliver pages (bounded): the `found` item, `absent` when every page was
 * read without it, `unknown` when the bound was reached first, so a lost or refused command is not proven either way.
 */
type Scan = { state: 'found'; item: DeliveryOrder } | { state: 'absent' | 'unknown' };
async function scanOut(session: Pick<SessionClient, 'authenticatedFetch'>, orderId: string): Promise<Scan> {
  for (let page = 0; page < maxOutPages; page += 1) {
    const out = await loadDeliveryOrders(session, 'OUT_FOR_DELIVERY', page);
    const item = out.items.find((entry) => entry.id === orderId);
    if (item) return { state: 'found', item };
    if ((page + 1) * out.size >= out.totalItems) return { state: 'absent' };
  }
  return { state: 'unknown' };
}

/**
 * The tab and page live only here, so a reload is back on To deliver. After every outcome the tab's page is read again,
 * the heading takes focus and the persistent status region tells the outcome; a lost answer is judged by the reloaded
 * state, never by guessing.
 */
function Deliveries() {
  const t = useTranslations('delivery');
  const errors = useTranslations('errors');
  const currency = useTranslations('storefront')('currency');
  const { authenticatedFetch } = useSession();
  const [query, setQuery] = useState<{ status: DeliveryStatus; page: number; attempt: number }>(
    { status: 'OUT_FOR_DELIVERY', page: 0, attempt: 0 });
  const [loaded, setLoaded] = useState<DeliveryOrderPage | null>(null);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [acting, setActing] = useState<Action | null>(null);
  const { pager, markTurn } = usePagerFocus(loaded);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let current = true;
    loadDeliveryOrders({ authenticatedFetch }, query.status, query.page).then(
      (result) => { if (current) setLoaded(result); },
      (reason: unknown) => { if (current) { setLoaded(null); setFailure(errorMessageKey(reason)); } },
    );
    return () => { current = false; };
  }, [authenticatedFetch, query]);

  function show(status: DeliveryStatus) {
    setFailure(null);
    setMessage(null);
    setLoaded(null);
    setQuery({ status, page: 0, attempt: 0 });
  }
  function turn(page: number) {
    markTurn();
    setMessage(null);
    setQuery({ ...query, page });
  }
  /** **Try again** reloads only the list. */
  function retry() {
    heading.current?.focus();
    setFailure(null);
    setMessage(null);
    setQuery({ ...query, attempt: query.attempt + 1 });
  }

  /**
   * Sends one pickup, then reads the Ready page again. `200` is picked up and `404` no longer assigned. A `409` is
   * changed, unless the Order is now On the way. After a lost answer an Order still Ready keeps the failure; otherwise
   * it is picked up when On the way, no longer assigned only when proven gone (the whole Ready list is one page, read as
   * page one, and every On the way page was read) and changed when that cannot be told. Other refusals show the failure.
   * When the reload fails, a known outcome is still told beside the list failure; a lost answer shows only the failure. The last
   * outcome is cleared first, so a repeated one is announced and focused again.
   */
  async function pickUp(item: DeliveryOrder): Promise<void> {
    const session = { authenticatedFetch };
    setFailure(null);
    setMessage(null);
    let outcome: Message | 'check' | ErrorMessageKey;
    let lost: unknown = null;
    try {
      await pickUpDeliveryOrder(session, item.id, item.version);
      outcome = 'done';
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 404) outcome = 'notAssigned';
      else if (reason instanceof ApiError && reason.code === 'STALE_UPDATE') outcome = 'changed';
      else if (uncertain(reason)) { outcome = 'check'; lost = reason; }
      else outcome = errorMessageKey(reason);
    }
    let message: Message | null = null;
    let failed: ErrorMessageKey | null = null;
    let ready: DeliveryOrderPage | null = null;
    try {
      ready = await loadDeliveryOrders(session, 'READY_FOR_DELIVERY', query.page);
      const stillReady = ready.items.some((entry) => entry.id === item.id);
      if (outcome === 'check') {
        if (stillReady) failed = errorMessageKey(lost);
        else {
          const out = (await scanOut(session, item.id)).state;
          message = out === 'found' ? 'done' : out === 'absent' && query.page === 0 && ready.totalItems <= ready.size
            ? 'notAssigned' : 'changed';
        }
      } else if (outcome === 'changed') {
        message = !stillReady && (await scanOut(session, item.id)).state === 'found' ? 'done' : 'changed';
      } else if (outcome === 'done' || outcome === 'notAssigned') message = outcome;
      else failed = outcome;
    } catch (reason) {
      if (outcome === 'done' || outcome === 'notAssigned' || outcome === 'changed') message = outcome;
      failed = errorMessageKey(outcome === 'check' ? lost : reason);
    }
    setFailure(failed);
    setMessage(message);
    if (ready && ready.items.length === 0 && ready.totalItems > 0 && query.page > 0) {
      // The last card of a later page was picked up: read the new last page instead of showing a blank list.
      setLoaded(null);
      setQuery({ ...query, page: Math.ceil(ready.totalItems / ready.size) - 1 });
    } else setLoaded(ready);
  }

  /**
   * Sends Delivered or Couldn't deliver, then reads the To deliver page again (§8). `200` is told as recorded and `404`
   * as no longer assigned; a `400` for a note the server refuses is answered in the dialog, which stays open. A `409` or a
   * lost answer is judged by the To deliver list, read whole within the bound: absent is already updated, present at
   * another version is changed, bound reached is changed, and a lost answer with the Order still at the sent version
   * wrote nothing, so only the failure shows. Other refusals show the failure. When the reload fails, a known outcome is
   * still told beside the list failure; a lost answer shows only the failure. The last outcome is cleared first, so a
   * repeated one is announced and focused again.
   */
  async function record(item: DeliveryOrder, note: string | null): Promise<'refused' | 'sent'> {
    const session = { authenticatedFetch };
    setFailure(null);
    setMessage(null);
    let outcome: Message | 'check' | ErrorMessageKey;
    let lost: unknown = null;
    try {
      if (note === null) await recordDelivered(session, item.id, item.version);
      else await recordFailedAttempt(session, item.id, item.version, note);
      outcome = note === null ? 'delivered' : 'failedRecorded';
    } catch (reason) {
      if (note !== null && reason instanceof ApiError && reason.status === 400) return 'refused';
      if (reason instanceof ApiError && reason.status === 404) outcome = 'notAssigned';
      else if (reason instanceof ApiError && reason.code === 'STALE_UPDATE') outcome = 'changed';
      else if (uncertain(reason)) { outcome = 'check'; lost = reason; }
      else outcome = errorMessageKey(reason);
    }
    let message: Message | null = null;
    let failed: ErrorMessageKey | null = null;
    let out: DeliveryOrderPage | null = null;
    try {
      out = await loadDeliveryOrders(session, 'OUT_FOR_DELIVERY', query.page);
      if (outcome === 'check' || outcome === 'changed') {
        const found = out.items.find((entry) => entry.id === item.id);
        const scan: Scan = found ? { state: 'found', item: found } : await scanOut(session, item.id);
        if (outcome === 'check' && scan.state === 'found' && scan.item.version === item.version) failed = errorMessageKey(lost);
        else message = scan.state === 'absent' ? 'alreadyUpdated' : 'changed';
      } else if (outcome === 'delivered' || outcome === 'failedRecorded' || outcome === 'notAssigned') message = outcome;
      else failed = outcome;
    } catch (reason) {
      if (outcome === 'delivered' || outcome === 'failedRecorded' || outcome === 'notAssigned' || outcome === 'changed') {
        message = outcome;
      }
      failed = errorMessageKey(outcome === 'check' ? lost : reason);
    }
    setFailure(failed);
    setMessage(message);
    if (out && out.items.length === 0 && out.totalItems > 0 && query.page > 0) {
      // The last card of a later page was recorded: read the new last page instead of showing a blank list.
      setLoaded(null);
      setQuery({ ...query, page: Math.ceil(out.totalItems / out.size) - 1 });
    } else setLoaded(out);
    return 'sent';
  }

  const end = loaded ? loaded.page * loaded.size + loaded.items.length : 0;
  return <>
    <h1 ref={heading} tabIndex={-1}>{t('title')}</h1>
    <div className="pill-tabs" role="group" aria-label={t('filterLabel')}>
      {deliveryStatuses.map((status) => <button key={status} type="button" aria-pressed={query.status === status}
        onClick={() => show(status)}>{t(`tabs.${status}`)}</button>)}
    </div>
    {/* Mounted with the page, so an outcome is a text change in a live region screen readers already track. */}
    <div role="status" className={message ? `alert ${successes.includes(message) ? 'alert-success' : 'alert-info'}` : undefined}>
      {message && <><Icon name={successes.includes(message) ? 'check' : 'info'} /><p>{t(message)}</p></>}
    </div>
    {failure && <div className="cart-error">
      <Alert tone="danger" focusOnShow>{errors(failure)}</Alert>
      <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
    </div>}
    {!loaded ? !failure && <p role="status" className="muted">{t('loading')}</p>
      : loaded.totalItems === 0 ? <p className="card card-pad">{t(`empty.${query.status}`)}</p>
      : <>
        {loaded.items.map((item) => <DeliveryCard key={item.id} item={item} currency={currency}
          onAct={(kind) => setActing({ kind, item })} />)}
        {loaded.totalItems > loaded.size && <div className="pager" ref={pager}>
          <span aria-live="polite">{t('showing', { start: loaded.page * loaded.size + 1, end, total: loaded.totalItems })}</span>
          <div className="row">
            <button type="button" className="btn btn-secondary" disabled={loaded.page === 0}
              onClick={() => turn(loaded.page - 1)}>{t('previous')}</button>
            <button type="button" className="btn btn-secondary" disabled={end >= loaded.totalItems}
              onClick={() => turn(loaded.page + 1)}>{t('next')}</button>
          </div>
        </div>}
      </>}
    {acting && (() => {
      const { kind, item } = acting;
      const onClose = (decided: boolean) => {
        setActing(null);
        // The dialog has closed, so the page is no longer inert: an outcome focuses the heading, Back the opener.
        if (decided) heading.current?.focus(); else document.getElementById(buttonId(kind, item.id))?.focus();
      };
      return kind === 'failed'
        ? <FailedAttemptDialog title={t('failedTitle')} send={(note) => record(item, note)} onClose={onClose} />
        : <ConfirmDialog title={t(kind === 'pickup' ? 'dialogTitle' : 'deliveredTitle')}
          body={t(kind === 'pickup' ? 'dialogBody' : 'deliveredBody', { trackingNumber: item.trackingNumber })}
          confirm={t(kind === 'pickup' ? 'pickedUp' : 'confirmDelivered')}
          onConfirm={() => kind === 'pickup' ? pickUp(item) : record(item, null).then(() => undefined)} onClose={onClose} />;
    })()}
  </>;
}

const buttonId = (kind: Action['kind'], orderId: string) => `${kind}-${orderId}`;

/** One assigned Order: Tracking Number and status, then who, where, what and how much to collect. */
function DeliveryCard({ item, currency, onAct }: { item: DeliveryOrder; currency: string; onAct: (kind: Action['kind']) => void }) {
  const t = useTranslations('delivery');
  const locale = useLocale() as Locale;
  return <article className="card delivery-card">
    <div className="card-head">
      <span className="mono strong">{item.trackingNumber}</span>
      <span className="row">
        {item.previousAttempt && <span className="chip chip-danger">{t('retryChip')}</span>}
        {item.cancellationRequested ? <span className="chip chip-warn">{t('cancelRequested')}</span>
          : <span className="chip chip-brand">{t(`status.${item.status}`)}</span>}
      </span>
    </div>
    <div className="card-body stack-s">
      {item.cancellationRequested && <Alert tone="warn">{t('cancelRequestedWarning')}</Alert>}
      {item.previousAttempt && <p className="muted small mb-0 review-reason">{t('previousAttempt', {
        time: formatDateTime(item.previousAttempt.at, locale), note: item.previousAttempt.note,
      })}</p>}
      <strong>{item.recipientName}</strong>
      <div><a className="btn btn-secondary" href={`tel:${item.mobile}`}><Icon name="phone" />{item.mobile}</a></div>
      <div className="addr"><Icon name="pin" /><span>{t('address', { addressLine: item.addressLine, city: item.city })}</span></div>
      <details className="order-more">
        <summary>{t('products', { count: item.lines.length })}</summary>
        <ul className="mt-8 mb-0">
          {item.lines.map((line, index) => <li key={index}>{t('line', {
            name: line.name, saleUnit: line.saleUnit, quantity: line.quantity,
          })}</li>)}
        </ul>
      </details>
      <div className="panel-tint row-between">
        <span className="small">{t('cash')}</span>
        <strong className="cash">{formatTaka(item.cashToCollect, currency, locale)}</strong>
      </div>
    </div>
    {item.status === 'READY_FOR_DELIVERY' && <div className="card-foot">
      {item.pickupAllowed
        ? <button id={buttonId('pickup', item.id)} type="button" className="btn btn-primary"
          onClick={() => onAct('pickup')}>{t('pickedUp')}</button>
        : <p className="muted mb-0">{t('notReady')}</p>}
    </div>}
    {item.status === 'OUT_FOR_DELIVERY' && <div className="card-foot row">
      <button id={buttonId('delivered', item.id)} type="button"
        className={item.cancellationRequested ? 'btn btn-secondary' : 'btn btn-primary'}
        onClick={() => onAct('delivered')}><Icon name="check" />{t('deliveredButton')}</button>
      <button id={buttonId('failed', item.id)} type="button" className="btn btn-danger-outline"
        onClick={() => onAct('failed')}>{t('failedButton')}</button>
    </div>}
  </article>;
}

/**
 * Asks before a pickup or a delivery. The confirming button is disabled while the request is in flight, so a double
 * press sends one request; Escape and **Back** send nothing and return focus to the card's button.
 */
function ConfirmDialog({ title, body, confirm: confirmLabel, onConfirm, onClose }: {
  title: string; body: string; confirm: string; onConfirm: () => Promise<void>; onClose: (decided: boolean) => void;
}) {
  const t = useTranslations('delivery');
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  const finished = useRef(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);

  /** Closes the modal first, so the caller can move focus into the page, and tells the caller once. */
  function finish(decided: boolean) {
    if (finished.current) return;
    finished.current = true;
    element.current?.close();
    onClose(decided);
  }
  function close() {
    if (!flight.current) finish(false);
  }
  async function confirm() {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      flight.current = false;
    }
    finish(true);
  }

  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}
    onKeyDown={trapFocus} onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      if (flight.current) dialog.showModal(); else close();
    }}>
    <div className="stack">
      <h2 id={`${id}-title`}>{title}</h2>
      <p id={`${id}-body`} className="mb-0">{body}</p>
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('back')}</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirm()}>
          {confirmLabel}</button>
      </div>
    </div>
  </dialog>;
}
