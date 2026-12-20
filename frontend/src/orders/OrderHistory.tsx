'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { formatDateTime } from '../lib/dateTime';
import { loadOrderPage, orderStatusChipClass, type OrderPage } from '../lib/orders';
import { Alert } from '../shell/Alert';
import { usePagerFocus } from '../shell/usePagerFocus';

/** `/account/orders`: the signed-in account's Orders, newest first. A session change starts the list again. */
export function OrderHistory() {
  const session = useSession();
  const t = useTranslations('orders');
  useSessionRedirect('account');
  if (!session.profile || session.signingOut) return session.restoring ? <p role="status" className="muted">{t('loading')}</p> : null;
  return <OrderList key={session.generation} />;
}

/**
 * The page number lives only here (plan D13). While the next page loads, the rows and the pager stay mounted and
 * enabled, so keyboard focus is kept; only the answer for the page last asked for is shown. **Try again** moves focus
 * to the heading, which stays mounted, before its button unmounts.
 */
function OrderList() {
  const t = useTranslations('orders');
  const locale = useLocale() as Locale;
  const errors = useTranslations('errors');
  const currency = useTranslations('storefront')('currency');
  const { authenticatedFetch } = useSession();
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<OrderPage | null>(null);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const { pager, markTurn } = usePagerFocus(loaded);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let current = true;
    loadOrderPage({ authenticatedFetch }, page).then(
      (result) => { if (current) setLoaded(result); },
      (reason: unknown) => { if (current) setFailure(errorMessageKey(reason)); },
    );
    return () => { current = false; };
  }, [authenticatedFetch, page, attempt]);

  function turn(next: number) {
    markTurn();
    setPage(next);
  }
  function retry() {
    heading.current?.focus();
    setFailure(null);
    setLoaded(null);
    setAttempt((value) => value + 1);
  }

  const pages = loaded ? Math.ceil(loaded.totalItems / loaded.size) : 0;
  return <>
    <h1 ref={heading} tabIndex={-1}>{t('title')}</h1>
    {failure ? <div className="cart-error">
      <Alert tone="danger" focusOnShow>{errors(failure)}</Alert>
      <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
    </div>
      : !loaded ? <p role="status" className="muted">{t('loading')}</p>
      : loaded.totalItems === 0 ? <section className="center empty-state">
        <h2>{t('emptyTitle')}</h2>
        <Link className="btn btn-primary" href="/">{t('startShopping')}</Link>
      </section>
      : <div className="card mt-16">
        <div className="table-wrap"><table className="table">
          <caption className="sr-only">{t('caption')}</caption>
          <thead className="table-head-hidden"><tr>{(['colOrder', 'colStatus', 'colTotal'] as const).map((column) =>
            <th key={column} scope="col"><span className="sr-only">{t(column)}</span></th>)}</tr></thead>
          <tbody>{loaded.items.map((order) => <tr key={order.id}>
            <td>
              <Link className="orders-link mono strong" href={`/account/orders/${order.id}`}>{order.trackingNumber}</Link>
              <div className="small muted">{formatDateTime(order.placedAt, locale)}</div>
            </td>
            <td><span className={orderStatusChipClass(order.status)}>{t(`status.${order.status}`)}</span></td>
            <td className="num strong">{formatTaka(order.total, currency, locale)}</td>
          </tr>)}</tbody>
        </table></div>
        {pages > 1 && <div className="pager" ref={pager}>
          <span aria-live="polite">{t('pageStatus', { page: loaded.page + 1, pages })}</span>
          <div className="row">
            <button type="button" className="btn btn-secondary" disabled={loaded.page === 0}
              onClick={() => turn(loaded.page - 1)}>{t('previous')}</button>
            <button type="button" className="btn btn-secondary" disabled={loaded.page + 1 >= pages}
              onClick={() => turn(loaded.page + 1)}>{t('next')}</button>
          </div>
        </div>}
      </div>}
    {loaded && !failure && <p className="small muted mt-16">
      {t.rich('guestPrompt', { link: (chunks) => <Link href="/track">{chunks}</Link> })}
    </p>}
  </>;
}
