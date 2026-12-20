'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { formatDateTime } from '../lib/dateTime';
import {
  cancelOrder, loadOrderDetail, orderStatusChipClass, requestRefund, type OrderDetail as OrderDetailData,
  type OrderDetailResult, type TrackedOrder,
} from '../lib/orders';
import { Alert } from '../shell/Alert';
import { CancelOrder } from './CancelOrder';
import { OrderProgress } from './OrderProgress';
import { RefundPanel, type RefundGateway } from './RefundPanel';

/**
 * `/account/orders/{orderId}`: one of the account's Orders from its stored snapshot. The view is keyed by session and
 * Order id, so an answer for an earlier session or Order is never shown.
 */
export function OrderDetail() {
  const session = useSession();
  const t = useTranslations('orders');
  const { orderId } = useParams<{ orderId: string }>();
  useSessionRedirect('account');
  if (!session.profile || session.signingOut) return session.restoring ? <p role="status" className="muted">{t('loadingDetail')}</p> : null;
  return <OrderView key={`${session.generation}:${orderId}`} orderId={orderId} />;
}

function OrderView({ orderId }: { orderId: string }) {
  const t = useTranslations('orders');
  const errors = useTranslations('errors');
  const { authenticatedFetch } = useSession();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<OrderDetailResult | null>(null);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const backLink = useRef<HTMLAnchorElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let current = true;
    loadOrderDetail({ authenticatedFetch }, orderId).then(
      (loaded) => { if (current) setResult(loaded); },
      (reason: unknown) => { if (current) setFailure(errorMessageKey(reason)); },
    );
    return () => { current = false; };
  }, [authenticatedFetch, orderId, attempt]);

  // The back link is the first node of the loading, failed and found views, so it stays mounted between them and
  // **Try again** can move focus to it before its own button unmounts.
  const gateway: RefundGateway<OrderDetailData> = {
    submit: async (reason) => ({ kind: 'found', order: await requestRefund({ authenticatedFetch }, orderId, reason) }),
    reload: () => loadOrderDetail({ authenticatedFetch }, orderId),
  };
  const back = <Link ref={backLink} className="orders-link" href="/account/orders">{t('backToOrders')}</Link>;
  function retry() {
    backLink.current?.focus();
    setFailure(null);
    setAttempt((value) => value + 1);
  }
  if (failure || !result) return <>
    {back}
    <h1>{t('detailTitle')}</h1>
    {failure ? <div className="cart-error">
      <Alert tone="danger" focusOnShow>{errors(failure)}</Alert>
      <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
    </div> : <p role="status" className="muted">{t('loadingDetail')}</p>}
  </>;
  if (result.kind === 'notFound') return <NotFound>{back}</NotFound>;
  const found = (loaded: OrderDetailResult) => (loaded.kind === 'found' ? loaded.order : null);
  const show = (order: OrderDetailData) => setResult({ kind: 'found', order });
  return <>{back}<CancelOrder<OrderDetailData>
    option={result.order.cancellation} focusHeading={() => heading.current?.focus()}
    send={async () => found(await cancelOrder({ authenticatedFetch }, orderId))}
    reload={async () => found(await loadOrderDetail({ authenticatedFetch }, orderId))}
    onOrder={(order) => setResult(order ? { kind: 'found', order } : { kind: 'notFound' })}>
    {(slots) => <OrderSnapshot order={result.order} headingRef={heading} {...slots} refund={<RefundPanel
      payment={result.order.payment} gateway={gateway} onOrder={show} onGone={() => setResult({ kind: 'notFound' })} />} />}
  </CancelOrder></>;
}

function NotFound({ children }: { children: ReactNode }) {
  const t = useTranslations('orders');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <>
    <h1 ref={heading} tabIndex={-1}>{t('notFoundTitle')}</h1>
    <p>{t('notFound')}</p>
    {children}
  </>;
}

/**
 * One Order's stored snapshot: the Tracking Number heading, status, the progress tracker (Ticket 41), lines, totals and, behind a disclosure, delivery and
 * history. Shared by the account details and the guest tracked view (Ticket 30 D16); `focusHeading` focuses the h1 on
 * arrival. `action` (Ticket 38) is the cancel button or support line, right of the header beside the status chip (none
 * when null), and `notices` shows its outcome below the header; its owner passes `headingRef` to focus the h1 once the
 * Order is cancelled. Ticket 35 adds the Paid row under Total (only once cash is recorded) and the `refund` block below
 * the products; Ticket 36 adds the Refunded row under Paid (only once something was refunded).
 */
export function OrderSnapshot({ order, focusHeading = false, action, notices, headingRef, refund }: {
  order: TrackedOrder; focusHeading?: boolean; action?: ReactNode; notices?: ReactNode;
  headingRef?: RefObject<HTMLHeadingElement | null>; refund?: ReactNode;
}) {
  const t = useTranslations('orders');
  const locale = useLocale() as Locale;
  const ownHeading = useRef<HTMLHeadingElement>(null);
  const heading = headingRef ?? ownHeading;
  useEffect(() => { if (focusHeading) heading.current?.focus(); }, [focusHeading, heading]);
  const currency = useTranslations('storefront')('currency');
  const taka = (amount: string) => formatTaka(amount, currency, locale);
  const placed = formatDateTime(order.placedAt, locale);
  const { delivery } = order;
  // Ticket 39 D14: "Total to pay" and "Originally" appear only once a revision has lowered the total.
  const revised = order.summary.total !== order.summary.originalTotal;
  const chip = <span className={orderStatusChipClass(order.status)}>{t(`status.${order.status}`)}</span>;
  return <>
    <div className="row-between">
      <div>
        <h1 ref={heading} className="mono mb-0" tabIndex={focusHeading || headingRef ? -1 : undefined}>{order.trackingNumber}</h1>
        <p className="muted mb-0">{t('placedLine', { date: placed, payment: t('cashOnDelivery') })}</p>
      </div>
      {action ? <div className="row">{chip}{action}</div> : chip}
    </div>
    {notices}
    <OrderProgress status={order.status} />
    <section className="card" aria-label={t('productsLabel')}>
      <div className="card-body">
        {order.lines.map((line, index) => <div key={index}
          className={line.quantity === 0 ? 'line-item no-thumb is-removed' : 'line-item no-thumb'}>
          <div>
            <strong className="name">{line.name}</strong>
            {line.quantity === 0 ? <div className="meta">{t('lines.removed')}</div> : <>
              <div className="meta">{t('lineMeta', { saleUnit: line.saleUnit, quantity: line.quantity, unitPrice: taka(line.unitPrice) })}</div>
              {line.quantity < line.originalQuantity
                && <div className="meta">{t('lines.reduced', { original: line.originalQuantity })}</div>}
            </>}
          </div>
          <div className="right"><strong>{taka(line.lineTotal)}</strong></div>
        </div>)}
      </div>
      <div className="card-foot totals">
        <div><span>{t('delivery')}</span><span>{taka(order.summary.deliveryFee)}</span></div>
        <div className="grand"><span>{revised ? t('totalToPay') : t('total')}</span><span>{taka(order.summary.total)}</span></div>
        {revised && <div className="muted"><span>{t('originally', { total: taka(order.summary.originalTotal) })}</span></div>}
        {order.payment.paid !== null && <div><span>{t('paid')}</span><span>{taka(order.payment.paid)}</span></div>}
        {Number(order.payment.refunded) > 0 && <div><span>{t('refunded')}</span><span>{taka(order.payment.refunded)}</span></div>}
      </div>
    </section>
    {refund}
    <details className="card card-pad order-more">
      <summary className="strong">{t('deliveryAndHistory')}</summary>
      <p className="small mt-16">
        {t('deliveryContact', { recipientName: delivery.recipientName, mobile: delivery.mobile })}<br />
        {t('deliveryAddress', { addressLine: delivery.addressLine, city: delivery.city })}
      </p>
      <ol className="timeline small">
        <li><strong>{t('placedEvent')}</strong><time dateTime={order.placedAt}>{placed}</time></li>
      </ol>
    </details>
  </>;
}
