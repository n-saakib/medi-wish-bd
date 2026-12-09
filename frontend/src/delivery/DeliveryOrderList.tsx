'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import {
  deliveryStatuses, loadDeliveryOrders, pickUpDeliveryOrder, type DeliveryOrder, type DeliveryOrderPage,
  type DeliveryStatus,
} from '../lib/deliveryOrders';
import { isDeliveryRole, type SessionClient } from '../lib/session';
import { Alert } from '../shell/Alert';
import { Icon } from '../shell/Icon';
import { trapFocus } from '../shell/trapFocus';
import { usePagerFocus } from '../shell/usePagerFocus';

/** A pickup's outcome as the page announces it (§8). */
type Message = 'done' | 'changed' | 'notAssigned';
/** After a lost answer, at most this many On the way pages are read to find the Order (20 per page). */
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
 * Whether the Order `orderId` is among the first On the way pages (bounded): `yes` when found, `no` when every page was
 * read without it, `unknown` when the bound was reached first, so a lost or refused pickup is not proven either way.
 */
async function onTheWay(session: Pick<SessionClient, 'authenticatedFetch'>, orderId: string): Promise<'yes' | 'no' | 'unknown'> {
  for (let page = 0; page < maxOutPages; page += 1) {
    const out = await loadDeliveryOrders(session, 'OUT_FOR_DELIVERY', page);
    if (out.items.some((item) => item.id === orderId)) return 'yes';
    if ((page + 1) * out.size >= out.totalItems) return 'no';
  }
  return 'unknown';
}

/**
 * The tab and page live only here, so a reload is back on Ready to pick up. After every pickup outcome the Ready page
 * is read again, the heading takes focus and the persistent status region tells the outcome; a lost answer is judged by
 * the reloaded state, never by guessing.
 */
function Deliveries() {
  const t = useTranslations('delivery');
  const errors = useTranslations('errors');
  const currency = useTranslations('storefront')('currency');
  const { authenticatedFetch } = useSession();
  const [query, setQuery] = useState<{ status: DeliveryStatus; page: number; attempt: number }>(
    { status: 'READY_FOR_DELIVERY', page: 0, attempt: 0 });
  const [loaded, setLoaded] = useState<DeliveryOrderPage | null>(null);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [picking, setPicking] = useState<DeliveryOrder | null>(null);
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
          const out = await onTheWay(session, item.id);
          message = out === 'yes' ? 'done' : out === 'no' && query.page === 0 && ready.totalItems <= ready.size
            ? 'notAssigned' : 'changed';
        }
      } else if (outcome === 'changed') {
        message = !stillReady && await onTheWay(session, item.id) === 'yes' ? 'done' : 'changed';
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

  const end = loaded ? loaded.page * loaded.size + loaded.items.length : 0;
  return <>
    <h1 ref={heading} tabIndex={-1}>{t('title')}</h1>
    <div className="pill-tabs" role="group" aria-label={t('filterLabel')}>
      {deliveryStatuses.map((status) => <button key={status} type="button" aria-pressed={query.status === status}
        onClick={() => show(status)}>{t(`tabs.${status}`)}</button>)}
    </div>
    {/* Mounted with the page, so an outcome is a text change in a live region screen readers already track. */}
    <div role="status" className={message ? `alert ${message === 'done' ? 'alert-success' : 'alert-info'}` : undefined}>
      {message && <><Icon name={message === 'done' ? 'check' : 'info'} /><p>{t(message)}</p></>}
    </div>
    {failure && <div className="cart-error">
      <Alert tone="danger" focusOnShow>{errors(failure)}</Alert>
      <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
    </div>}
    {!loaded ? !failure && <p role="status" className="muted">{t('loading')}</p>
      : loaded.totalItems === 0 ? <p className="card card-pad">{t(`empty.${query.status}`)}</p>
      : <>
        {loaded.items.map((item) => <DeliveryCard key={item.id} item={item} currency={currency}
          onPickUp={() => setPicking(item)} />)}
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
    {picking && <PickupDialog item={picking} onPickUp={pickUp} onClose={(decided) => {
      const opener = picking.id;
      setPicking(null);
      // The dialog has closed, so the page is no longer inert: an outcome focuses the heading, Back the opener.
      if (decided) heading.current?.focus(); else document.getElementById(pickupButtonId(opener))?.focus();
    }} />}
  </>;
}

const pickupButtonId = (orderId: string) => `pickup-${orderId}`;

/** One assigned Order: Tracking Number and status, then who, where, what and how much to collect. */
function DeliveryCard({ item, currency, onPickUp }: { item: DeliveryOrder; currency: string; onPickUp: () => void }) {
  const t = useTranslations('delivery');
  return <article className="card delivery-card">
    <div className="card-head">
      <span className="mono strong">{item.trackingNumber}</span>
      <span className="chip chip-brand">{t(`status.${item.status}`)}</span>
    </div>
    <div className="card-body stack-s">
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
        <strong className="cash">{formatTaka(item.cashToCollect, currency)}</strong>
      </div>
    </div>
    {item.status === 'READY_FOR_DELIVERY' && <div className="card-foot">
      {item.pickupAllowed
        ? <button id={pickupButtonId(item.id)} type="button" className="btn btn-primary"
          onClick={onPickUp}>{t('pickedUp')}</button>
        : <p className="muted mb-0">{t('notReady')}</p>}
    </div>}
  </article>;
}

/**
 * Asks before the pickup. **Picked up** is disabled while the request is in flight, so a double press sends one request;
 * Escape and **Back** send nothing and return focus to the card's **Picked up**.
 */
function PickupDialog({ item, onPickUp, onClose }: {
  item: DeliveryOrder; onPickUp: (item: DeliveryOrder) => Promise<void>; onClose: (decided: boolean) => void;
}) {
  const t = useTranslations('delivery');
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
      await onPickUp(item);
    } finally {
      flight.current = false;
    }
    finish(true);
  }

  return <dialog ref={element} className="discount-dialog" aria-labelledby="pickup-title" aria-describedby="pickup-body"
    onKeyDown={trapFocus} onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      if (flight.current) dialog.showModal(); else close();
    }}>
    <div className="stack">
      <h2 id="pickup-title">{t('dialogTitle')}</h2>
      <p id="pickup-body" className="mb-0">{t('dialogBody', { trackingNumber: item.trackingNumber })}</p>
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('back')}</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirm()}>
          {t('pickedUp')}</button>
      </div>
    </div>
  </dialog>;
}
