'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { formatDateTime } from '../lib/dateTime';
import {
  confirmStaffOrder, loadStaffOrderDetail, maxRevisions, reviewChipClass, staffOrderTimeline, statusChipClass,
  type StaffOrderDetail as Order, type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { Alert } from '../shell/Alert';
import { Icon } from '../shell/Icon';
import { trapFocus } from '../shell/trapFocus';
import { CancelOrderAction, type CancelOutcome } from './CancelOrderAction';
import { CancellationRequestAction, CancellationRequestCard, type RequestOutcome } from './CancellationRequestAction';
import { PaymentDetails, RecordCollectionAction, type CollectionOutcome } from './CollectionSection';
import { CustomerMessagesSection, FollowUpAlert, useCustomerMessages } from './CustomerMessages';
import {
  DeliveryPersonCard, FailedDeliveryActions, MarkReadyAction, RecordReturnAction, type DispatchOutcome,
} from './DispatchSection';
import { GuestPasswordSection, type GuestPasswordChange } from './GuestPasswordSection';
import { ManualReviewSection, type ReviewOutcome } from './ManualReviewSection';
import { ReviseOrderAction, type ReviseOutcome } from './ReviseOrderAction';
import { RefundSection, type RefundOutcome } from './RefundSection';

/** What the last command left to say; a load or command failure is shown with **Try again** instead. */
type Notice = 'confirmed' | 'stale' | 'wentThrough' | 'guestPasswordStale' | 'approved' | 'rejected' | 'reviewWentThrough'
  | 'ready' | 'changed' | 'retried' | 'returned' | 'failedRecorded' | 'dispatchWentThrough' | 'collectionRecorded'
  | 'collectionVoided' | 'cancelled' | 'cancelWentThrough' | 'revised' | 'reviseWentThrough' | 'refundApproved'
  | 'refundRejected' | 'refundWentThrough' | 'refundRecorded' | 'refundRecordWentThrough' | 'requestRecorded'
  | 'requestWentThrough' | 'noteAdded' | 'noteWentThrough';
/** Notices told in the page's polite status region while focus moves to the heading. */
type PoliteNotice = 'approved' | 'rejected' | 'ready' | 'changed' | 'retried' | 'returned' | 'failedRecorded'
  | 'collectionRecorded' | 'collectionVoided' | 'cancelled' | 'revised' | 'refundApproved' | 'refundRejected'
  | 'refundRecorded' | 'requestRecorded' | 'noteAdded';

/**
 * `/staff/orders/{orderId}`: one Order for Admins and Moderators, with **Confirm order** while it is Placed, **Mark
 * ready for delivery** while it is Confirmed and the **Delivery person** card once it can be or has been assigned
 * (Ticket 40 §10.1), and the **Manual review** card while its review is pending (Ticket 37 D18). Ticket 38 adds the
 * secondary **Cancel order** beside the primary action while the Order is Placed, Confirmed or Ready, and Ticket 39 the
 * secondary **Reduce or remove** before it (hidden once the Order holds 20 revisions). Ticket 43 adds the secondary
 * **Record cancellation request** (or **Record return** once a request is open) while the Order is Out for delivery or
 * Failed, and the **Cancellation request** card. Ticket 52 adds the
 * follow-up alert for undelivered customer messages and the collapsed **Customer messages** section. The view is keyed
 * by session and Order id, so an answer for an earlier session or Order is never shown.
 */
export function StaffOrderDetail() {
  const session = useSession();
  const t = useTranslations('staffOrders');
  const { orderId } = useParams<{ orderId: string }>();
  useSessionRedirect('staff');
  if (!session.profile || session.staff !== true || session.signingOut) {
    return session.restoring ? <p role="status" className="muted">{t('loadingDetail')}</p> : null;
  }
  return <DetailView key={`${session.generation}:${orderId}`} orderId={orderId} username={session.profile.username} />;
}

/** Whether `error` may hide a committed confirm: no answer, an unreadable answer or a server failure (plan §7.3). */
function uncertain(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 0 || error.code === 'INVALID_RESPONSE' || error.status >= 500;
}

function DetailView({ orderId, username }: { orderId: string; username: string }) {
  const t = useTranslations('staffOrders');
  const locale = useLocale() as Locale;
  const errors = useTranslations('errors');
  const guestPassword = useTranslations('staffGuestPassword');
  const review = useTranslations('manualReview');
  const dispatch = useTranslations('dispatch');
  const outcomeCopy = useTranslations('outcome');
  const collection = useTranslations('collection');
  const refundCopy = useTranslations('staffOrders.refund');
  const requestCopy = useTranslations('staffOrders.cancellationRequest');
  const { authenticatedFetch } = useSession();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<StaffOrderDetailResult | null>(null);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState(false);
  // True while a **Try again** reload is in flight: Confirm order is hidden so a late reload can't overwrite a confirm.
  const [reloading, setReloading] = useState(false);
  const pendingRef = useRef(false);
  // Set when a confirm outcome places focus itself; the dialog's later, queued `close` event then leaves focus alone.
  const outcomeFocusRef = useRef(false);
  const ordersLink = useRef<HTMLAnchorElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const messagesSummary = useRef<HTMLElement>(null);

  useEffect(() => {
    let current = true;
    loadStaffOrderDetail({ authenticatedFetch }, orderId).then(
      (loaded) => { if (current) { setResult(loaded); setReloading(false); } },
      (reason: unknown) => { if (current) { setFailure(errorMessageKey(reason)); setReloading(false); } },
    );
    return () => { current = false; };
  }, [authenticatedFetch, orderId, attempt]);
  // A decision removes the card that held focus; the heading keeps focus in the page. Alerts take focus themselves.
  useEffect(() => {
    if (notice && politeNotice(notice)) heading.current?.focus();
  }, [notice]);

  // The breadcrumb's Orders link is the first node of every view, so **Try again** can move focus to it before its
  // own button unmounts.
  function retry() {
    ordersLink.current?.focus();
    setFailure(null);
    setNotice(null);
    setReloading(true);
    setAttempt((value) => value + 1);
  }
  /** After the guest password dialog closes: reload the detail when the command may have changed it (Ticket 45). */
  function guestPasswordClosed(change: GuestPasswordChange) {
    if (change === 'none') return;
    setFailure(null);
    setNotice(change === 'stale' ? 'guestPasswordStale' : null);
    setReloading(true);
    setAttempt((value) => value + 1);
  }
  /** After a review command has finished and its dialog closed (Ticket 37 §7.2). */
  function reviewed(outcome: ReviewOutcome) {
    setFailure(outcome.failure ?? null);
    setNotice(outcome.notice ?? null);
    if (outcome.order) setResult(outcome.order);
  }
  /** When a Mark ready, change, retry, return or failed-attempt command starts: clear the last outcome, so a repeated one is announced and focused again. */
  function dispatchStarted() {
    setFailure(null);
    setNotice(null);
  }
  /** After a delivery command has finished and its dialog closed (Ticket 40 and 41 §10.1). */
  function dispatched(outcome: DispatchOutcome) {
    setFailure(outcome.failure ?? null);
    setNotice(outcome.notice ?? null);
    if (outcome.order) setResult(outcome.order);
  }
  /**
   * After a collection command has finished and its dialog closed (Ticket 42 §8.1): a failure stays in the dialog, except
   * a failed reload after a `409`, shown with **Try again**.
   */
  function collected(outcome: CollectionOutcome) {
    setFailure(outcome.failure ?? null);
    setNotice(outcome.notice ?? null);
    if (outcome.order) setResult(outcome.order);
  }
  /** After a cancel has finished and its dialog closed (Ticket 38 §10.3). */
  function cancelled(outcome: CancelOutcome) {
    setFailure(outcome.failure ?? null);
    setNotice(outcome.notice ?? null);
    if (outcome.order) setResult(outcome.order);
  }
  /** After a revision has finished and its dialog closed (Ticket 39 §10.1). */
  function revised(outcome: ReviseOutcome) {
    setFailure(outcome.failure ?? null);
    setNotice(outcome.notice ?? null);
    if (outcome.order) setResult(outcome.order);
  }
  /** After a Cancellation Request or coordination note has finished and its dialog closed (Ticket 43 §10.1). */
  function requested(outcome: RequestOutcome) {
    setFailure(outcome.failure ?? null);
    setNotice(outcome.notice ?? null);
    if (outcome.order) setResult(outcome.order);
  }
  /** After a refund decision has finished and its dialog closed (Ticket 35 A9): the same rule as a collection command. */
  function refunded(outcome: RefundOutcome) {
    setFailure(outcome.failure ?? null);
    setNotice(outcome.notice ?? null);
    if (outcome.order) setResult(outcome.order);
  }
  function closeDialog() {
    if (!pendingRef.current) dialog.current?.close();
  }

  /**
   * Sends one confirm. A `409` (always `STALE_UPDATE`, plan D7) or an uncertain failure closes the dialog and reloads:
   * Confirmed by this user after an uncertain failure went through; Confirmed otherwise is stale; still Placed keeps
   * the failure, whose **Try again** only reloads. Other refusals keep the page and show the failure.
   */
  async function confirm(order: Order) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setNotice(null);
    setFailure(null);
    let outcome: { order?: StaffOrderDetailResult; notice?: Notice; failure?: ErrorMessageKey } = {};
    try {
      outcome = { order: { kind: 'found', order: await confirmStaffOrder({ authenticatedFetch }, order.id, order.version) },
        notice: 'confirmed' };
    } catch (reason) {
      const stale = reason instanceof ApiError && reason.code === 'STALE_UPDATE';
      if (reason instanceof ApiError && reason.status === 404) outcome = { order: { kind: 'notFound' } };
      else if (!stale && !uncertain(reason)) outcome = { failure: errorMessageKey(reason) };
      else {
        try {
          const reloaded = await loadStaffOrderDetail({ authenticatedFetch }, order.id);
          const confirmedBy = reloaded.kind === 'found' && reloaded.order.status === 'CONFIRMED'
            ? reloaded.order.history.findLast((entry) => entry.status === 'CONFIRMED')?.actor ?? null : undefined;
          outcome = { order: reloaded };
          if (stale) outcome.notice = 'stale';
          else if (confirmedBy === undefined) outcome.failure = errorMessageKey(reason);
          else outcome.notice = confirmedBy === username ? 'wentThrough' : 'stale';
        } catch (reloadReason) {
          outcome = { failure: errorMessageKey(stale ? reloadReason : reason) };
        }
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
    outcomeFocusRef.current = true;
    dialog.current?.close();
    if (outcome.order) setResult(outcome.order);
    if (outcome.notice) setNotice(outcome.notice);
    if (outcome.failure) setFailure(outcome.failure);
    // Success removes Confirm order; the heading keeps focus in the page. Alerts take focus themselves.
    if (outcome.notice === 'confirmed') heading.current?.focus();
  }

  const order = result?.kind === 'found' ? result.order : null;
  const messages = useCustomerMessages(orderId, order?.version ?? null);
  const decided = notice && politeNotice(notice) ? notice : null;
  const assignable = order && (order.status === 'CONFIRMED' || order.deliveryPerson !== null);
  const cancellable = order && !reloading
    && (order.status === 'PLACED' || order.status === 'CONFIRMED' || order.status === 'READY_FOR_DELIVERY');
  const delivering = order && !reloading && (order.status === 'OUT_FOR_DELIVERY' || order.status === 'FAILED_DELIVERY');
  const breadcrumb = <nav className="breadcrumb storefront-breadcrumb" aria-label={t('breadcrumb')}>
    <Link ref={ordersLink} href="/staff/orders">{t('title')}</Link>
    {order && <><span aria-hidden="true">/</span><span className="mono">{order.trackingNumber}</span></>}
  </nav>;
  const failureAlert = failure && <div className="cart-error">
    <Alert tone="danger" focusOnShow>{errors(failure)}</Alert>
    <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
  </div>;

  if (result?.kind === 'notFound') return <>{breadcrumb}<NotFound /></>;
  if (!order) return <>
    {breadcrumb}
    <h1>{t('detailTitle')}</h1>
    {failureAlert || <p role="status" className="muted">{t('loadingDetail')}</p>}
  </>;
  return <>
    {breadcrumb}
    <div className="page-head">
      <div>
        <div className="row">
          <h1 ref={heading} tabIndex={-1} className="mono">{order.trackingNumber}</h1>
          <span className={statusChipClass(order.status)}>{t(`status.${order.status}`)}</span>
          {order.review !== 'NOT_REQUIRED' && !(order.review === 'PENDING' && order.status === 'CANCELLED')
            && <span className={reviewChipClass(order.review)}>
            {t(`review.${order.review}`)}</span>}
          {order.orderType === 'GUEST' && <span className="chip">{t('type.GUEST')}</span>}
        </div>
        <p>{t('meta', { date: formatDateTime(order.placedAt, locale) })}</p>
      </div>
      {(cancellable || delivering) && <div className="row">
        {order.status === 'PLACED' && !reloading && <button ref={confirmButton} type="button" className="btn btn-primary"
          onClick={() => { outcomeFocusRef.current = false; dialog.current?.showModal(); }}>{t('confirm')}</button>}
        {order.status === 'CONFIRMED' && !reloading && <MarkReadyAction order={order} username={username}
          onStart={dispatchStarted} onOutcome={dispatched} />}
        {order.status === 'FAILED_DELIVERY' && !reloading && <FailedDeliveryActions order={order} username={username}
          onStart={dispatchStarted} onOutcome={dispatched} />}
        {cancellable && order.revision <= maxRevisions && <ReviseOrderAction order={order} username={username}
          onStart={dispatchStarted} onOutcome={revised} />}
        {cancellable && <CancelOrderAction order={order} username={username} onStart={dispatchStarted}
          onOutcome={cancelled} />}
        {delivering && order.status === 'OUT_FOR_DELIVERY' && order.cancellationRequest !== null
          && <RecordReturnAction order={order} username={username} onStart={dispatchStarted} onOutcome={dispatched} />}
        {delivering && order.cancellationRequest === null && <CancellationRequestAction order={order} username={username}
          onStart={dispatchStarted} onOutcome={requested} />}
      </div>}
      {order.status === 'DELIVERED' && order.payment.state === 'NOT_COLLECTED' && !reloading
        && <RecordCollectionAction order={order} username={username} onStart={dispatchStarted} onOutcome={collected} />}
    </div>
    {failureAlert}
    {notice === 'confirmed' && <Alert tone="success">{t('confirmed')}</Alert>}
    {notice === 'stale' && <Alert tone="warn" urgent focusOnShow>{t('stale')}</Alert>}
    {notice === 'wentThrough' && <Alert tone="success" urgent focusOnShow>{t('confirmWentThrough')}</Alert>}
    {notice === 'guestPasswordStale' && <Alert tone="warn" urgent focusOnShow>{guestPassword('stale')}</Alert>}
    {/* Mounted empty with the Order, so a decision's or dispatch's message is a text change in a live region screen
        readers already track while focus moves to the heading. */}
    <div role="status" className={decided ? 'alert alert-success' : undefined}>
      {decided && <><Icon name="check" /><p>{decided === 'ready' || decided === 'changed' ? dispatch(decided)
        : decided === 'retried' || decided === 'returned' || decided === 'failedRecorded' ? outcomeCopy(decided)
        : decided === 'collectionRecorded' ? collection('recorded') : decided === 'collectionVoided' ? collection('voided')
        : decided === 'cancelled' ? t('cancelOrder.cancelled') : decided === 'revised' ? t('revise.revised')
        : decided === 'refundApproved' ? refundCopy('approved') : decided === 'refundRejected' ? refundCopy('rejected')
        : decided === 'refundRecorded' ? refundCopy('recorded')
        : decided === 'requestRecorded' ? requestCopy('recorded') : decided === 'noteAdded' ? requestCopy('noteAdded')
        : review(decided)}</p></>}
    </div>
    {notice === 'reviewWentThrough' && <Alert tone="success" urgent focusOnShow>{review('wentThrough')}</Alert>}
    {notice === 'dispatchWentThrough' && <Alert tone="success" urgent focusOnShow>{dispatch('wentThrough')}</Alert>}
    {notice === 'cancelWentThrough' && <Alert tone="success" urgent focusOnShow>{t('cancelOrder.wentThrough')}</Alert>}
    {notice === 'reviseWentThrough' && <Alert tone="success" urgent focusOnShow>{t('revise.wentThrough')}</Alert>}
    {notice === 'refundWentThrough' && <Alert tone="success" urgent focusOnShow>{refundCopy('wentThrough')}</Alert>}
    {notice === 'refundRecordWentThrough' && <Alert tone="success" urgent focusOnShow>{refundCopy('record.wentThrough')}</Alert>}
    {notice === 'requestWentThrough' && <Alert tone="success" urgent focusOnShow>{requestCopy('wentThrough')}</Alert>}
    {notice === 'noteWentThrough' && <Alert tone="success" urgent focusOnShow>{requestCopy('noteWentThrough')}</Alert>}
    <FollowUpAlert messages={messages} orderId={order.id} mobile={order.delivery.mobile} summary={messagesSummary}
      onNotFound={() => setResult({ kind: 'notFound' })} />
    {order.cancellationRequest && <CancellationRequestCard order={order}
      request={order.cancellationRequest} username={username} locked={reloading} onStart={dispatchStarted}
      onOutcome={requested} />}
    {/* Approve is primary only when the header shows no primary action (Confirm order, Mark ready for delivery). */}
    {reviewable(order) && !reloading && <ManualReviewSection order={order} revision={order.revision} username={username}
      primary={order.status !== 'PLACED' && order.status !== 'CONFIRMED'} onOutcome={reviewed} />}
    <OrderContent order={order} dispatch={assignable && <DeliveryPersonCard order={order} username={username}
      locked={reloading} onStart={dispatchStarted} onOutcome={dispatched} />}
      payment={<>
        <PaymentDetails order={order} username={username} locked={reloading} onStart={dispatchStarted} onOutcome={collected} />
        {/* Review refund and Record refund sent are primary only when the header (Record cash collected included) and the Manual review card show no
            primary action. */}
        <RefundSection order={order} username={username} locked={reloading} onStart={dispatchStarted} onOutcome={refunded}
          primary={order.status !== 'PLACED' && order.status !== 'CONFIRMED' && order.status !== 'FAILED_DELIVERY'
            && !(order.status === 'DELIVERED' && order.payment.state === 'NOT_COLLECTED') && !reviewable(order)} />
      </>}
      messages={<CustomerMessagesSection messages={messages} summary={messagesSummary} />} />
    {order.guestAccess && <GuestPasswordSection orderId={order.id} trackingNumber={order.trackingNumber}
      credentialVersion={order.guestAccess.credentialVersion} onClosed={guestPasswordClosed} />}
    {order.status === 'PLACED' && <dialog ref={dialog} className="discount-dialog" aria-labelledby="confirm-order-title"
      aria-describedby="confirm-order-body" onKeyDown={trapFocus}
      onCancel={(event) => { if (pendingRef.current) event.preventDefault(); }}
      onClose={() => { if (!pendingRef.current && !outcomeFocusRef.current) confirmButton.current?.focus(); }}>
      <div className="stack">
        <h2 id="confirm-order-title">{t('dialogTitle')}</h2>
        <p id="confirm-order-body">{t('dialogBody')}</p>
        <div className="row">
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={closeDialog}>{t('cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => void confirm(order)}>
            {t('confirm')}</button>
        </div>
      </div>
    </dialog>}
  </>;
}

/**
 * Whether the Manual review card is offered: review pending and the Order Placed, Confirmed (D18) or Ready for
 * delivery (Ticket 40 OD10: pickup waits for the approval).
 */
function reviewable(order: Pick<Order, 'status' | 'review'>): boolean {
  return order.review === 'PENDING'
    && (order.status === 'PLACED' || order.status === 'CONFIRMED' || order.status === 'READY_FOR_DELIVERY');
}

function politeNotice(notice: Notice): notice is PoliteNotice {
  return notice === 'approved' || notice === 'rejected' || notice === 'ready' || notice === 'changed'
    || notice === 'retried' || notice === 'returned' || notice === 'failedRecorded' || notice === 'collectionRecorded'
    || notice === 'collectionVoided' || notice === 'cancelled' || notice === 'revised' || notice === 'refundApproved'
    || notice === 'refundRejected' || notice === 'refundRecorded' || notice === 'requestRecorded'
    || notice === 'noteAdded';
}

function NotFound() {
  const t = useTranslations('staffOrders');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <>
    <h1 ref={heading} tabIndex={-1}>{t('notFoundTitle')}</h1>
    <p>{t('notFound')}</p>
  </>;
}

type ContentsTab = 'current' | 'original';
const contentsTabs: ContentsTab[] = ['current', 'original'];

/**
 * The Contents card: the lines and totals. Once the Order has been revised (Ticket 39 §10.1) its header holds the
 * **Current (vN)** and **Original** tabs, a removed line is struck with a **Removed** chip and a lowered line says
 * "{original} → {now}", and the totals read Original order value, Delivery fee (fixed) and Current total. An Order never
 * revised shows its lines and totals as placed.
 */
function ContentsCard({ order }: { order: Order }) {
  const t = useTranslations('staffOrders');
  const locale = useLocale() as Locale;
  const currency = useTranslations('storefront')('currency');
  const taka = (amount: string) => formatTaka(amount, currency, locale);
  const id = useId();
  const [tab, setTab] = useState<ContentsTab>('current');
  const tabButtons = useRef<Record<ContentsTab, HTMLButtonElement | null>>({ current: null, original: null });
  const { summary } = order;
  const revised = order.revision > 1;

  /** Arrow keys and Home/End move focus and selection between the tabs. */
  function moveTab(event: KeyboardEvent<HTMLButtonElement>) {
    const shift = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? contentsTabs.length - 1
      : shift === 0 ? null : (contentsTabs.indexOf(tab) + shift + contentsTabs.length) % contentsTabs.length;
    if (next === null) return;
    event.preventDefault();
    setTab(contentsTabs[next]);
    tabButtons.current[contentsTabs[next]]?.focus();
  }

  return <section className="card" aria-label={t('productsLabel')}>
    {revised && <div className="card-head">
      <div role="tablist" aria-label={t('productsLabel')} className="tabs">
        {contentsTabs.map((name) => <button key={name} ref={(element) => { tabButtons.current[name] = element; }} type="button"
          role="tab" id={`${id}-${name}-tab`} aria-selected={tab === name} aria-controls={`${id}-panel`}
          tabIndex={tab === name ? 0 : -1} className={tab === name ? 'is-active' : undefined}
          onClick={() => setTab(name)} onKeyDown={moveTab}>
          {name === 'current' ? t('contents.current', { revision: order.revision }) : t('contents.original')}</button>)}
      </div>
    </div>}
    <div className="card-body" {...(revised ? { role: 'tabpanel', id: `${id}-panel`, 'aria-labelledby': `${id}-${tab}-tab`, tabIndex: 0 } : {})}>
      {order.lines.map((line) => {
        const original = revised && tab === 'original';
        const removed = !original && line.quantity === 0;
        const quantity = original ? line.originalQuantity : line.quantity;
        return <div key={line.line} className={removed ? 'line-item no-thumb is-removed' : 'line-item no-thumb'}>
          <div>
            <strong className="name">{line.name}</strong>
            {removed && <> <span className="chip chip-warn">{t('contents.removed')}</span></>}
            {line.requiresReview && <> <span className="chip chip-warn">{t('requiresReview')}</span></>}
            {line.genericName && <div className="meta">{line.genericName}</div>}
            {quantity > 0 && <div className="meta">{t('lineMeta', { saleUnit: line.saleUnit, quantity, unitPrice: taka(line.unitPrice) })}</div>}
            {!original && line.quantity !== line.originalQuantity
              && <div className="meta">{t('contents.change', { from: line.originalQuantity, to: line.quantity })}</div>}
          </div>
          <div className="right"><strong>{taka(original ? line.originalLineTotal : line.lineTotal)}</strong></div>
        </div>;
      })}
    </div>
    {revised ? <div className="card-foot totals">
      <div><span>{t('contents.originalValue')}</span><span>{taka(summary.originalTotal)}</span></div>
      <div><span>{t('contents.deliveryFeeFixed')}</span><span>{taka(summary.deliveryFee)}</span></div>
      <div className="grand"><span>{t('contents.currentTotal')}</span><span>{taka(summary.total)}</span></div>
    </div> : <div className="card-foot totals">
      <div><span>{t('items')}</span><span>{taka(summary.items)}</span></div>
      {summary.saving !== '0.00' && <div className="save"><span>{t('saving')}</span><span>{taka(summary.saving)}</span></div>}
      <div><span>{t('delivery')}</span><span>{taka(summary.deliveryFee)}</span></div>
      <div className="grand"><span>{t('total')}</span><span>{taka(summary.total)}</span></div>
    </div>}
  </section>;
}

/**
 * The Order's lines and totals, then the `dispatch` card (Ticket 40), then its delivery snapshot, the `payment`
 * disclosure (Ticket 42), customer `messages` (Ticket 52) and history behind closed disclosures (D17).
 */
function OrderContent({ order, dispatch, payment, messages }: {
  order: Order; dispatch: ReactNode; payment: ReactNode; messages: ReactNode;
}) {
  const t = useTranslations('staffOrders');
  const locale = useLocale() as Locale;
  const dispatchCopy = useTranslations('dispatch');
  const { delivery } = order;
  /** A revision's changes as its History line words them: "reduced {name} {from} → {to}" or "removed {name}", by `; `. */
  const revisionChanges = (revision: Order['revisions'][number]) => revision.changes.map((change) => {
    const name = order.lines.find((line) => line.line === change.line)?.name ?? '';
    return change.to === 0 ? t('historyEntry.removedChange', { name })
      : t('historyEntry.reducedChange', { name, change: t('contents.change', { from: change.from, to: change.to }) });
  }).join(t('historyEntry.changeSeparator'));
  return <>
    {/* Keyed by revision, so a new revision shows the Current tab again. */}
    <ContentsCard key={order.revision} order={order} />
    {dispatch}
    <details className="card card-pad order-more">
      <summary className="strong">{t('deliveryDetails')}</summary>
      <dl className="dl mt-16">
        <dt>{t('recipient')}</dt><dd>{delivery.recipientName}</dd>
        <dt>{t('mobile')}</dt><dd>{delivery.mobile}</dd>
        <dt>{t('address')}</dt><dd>{delivery.addressLine}</dd>
        <dt>{t('city')}</dt><dd>{delivery.city}</dd>
      </dl>
    </details>
    {payment}
    {messages}
    <details className="card card-pad order-more">
      <summary className="strong">{t('history')}</summary>
      <ol className="timeline small mt-16">
        {staffOrderTimeline(order).map((line, index) => {
          const time = formatDateTime(line.entry.at, locale);
          const actor = line.entry.actor ?? t('formerStaff');
          const formerUser = dispatchCopy('formerUser');
          // Ticket 38 §4.4: a cancellation by the customer, or by staff with the reason as the note.
          const cancelKey = line.kind === 'status' && line.entry.status === 'CANCELLED'
            ? line.entry.byCustomer ? 'CANCELLED_BY_CUSTOMER' : line.entry.note !== null ? 'CANCELLED_NOTE' : null : null;
          return <li key={index}>
            <time dateTime={line.entry.at}>{line.kind === 'revision'
              ? t('historyEntry.revision', { revision: line.entry.revision, changes: revisionChanges(line.entry), time, actor })
              : line.kind === 'assignment'
              ? dispatchCopy('changedEntry', { deliveryPerson: line.entry.deliveryPerson ?? formerUser, time, actor })
              : t(`historyEntry.${cancelKey ?? (line.kind === 'status' ? line.entry.status : line.entry.decision)}`, {
                time, actor, deliveryPerson: line.kind === 'status' ? line.deliveryPerson ?? formerUser : '',
                note: line.kind === 'status' ? line.entry.note ?? '' : '',
              })}</time>
            {line.kind === 'review' && line.entry.reason !== null
              && <p className="review-reason mb-0">{line.entry.reason}</p>}
            {line.kind === 'revision' && <p className="review-reason mb-0">{t('historyEntry.agreement', { note: line.entry.note })}</p>}
          </li>;
        })}
      </ol>
    </details>
  </>;
}
