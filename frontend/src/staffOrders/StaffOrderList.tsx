'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { formatDateTime } from '../lib/dateTime';
import {
  loadStaffOrderPage, reviewChipClass, statusChipClass, type StaffOrderFilter, type StaffOrderPage,
} from '../lib/staffOrders';
import { Alert } from '../shell/Alert';
import { usePagerFocus } from '../shell/usePagerFocus';

/**
 * Ticket 37 §7.4: Review (the Pending Approval queue, oldest first) between Placed and Confirmed. Ticket 42: Cash to
 * record after Failed delivery. Ticket 35: Refunds (Orders with a refund request to review) after Cash to record. Ticket 36:
 * Refunds to send (Orders with an approved refund not yet recorded) after Refunds. Ticket 52: Failed messages (Orders with a
 * customer message to follow up) before All.
 */
const filters: StaffOrderFilter[] = ['PLACED', 'REVIEW', 'CONFIRMED', 'READY_FOR_DELIVERY', 'FAILED_DELIVERY', 'CASH_TO_RECORD',
  'REFUNDS', 'REFUNDS_TO_SEND', 'MESSAGES', 'ALL'];

/**
 * `/staff/orders`: every placed Order for Admins and Moderators, by status, review or failed-messages tab. A session change starts
 * the queue again. `initialFilter` is the tab the address named (`?tab=`, Ticket 48 D16); it applies only while the address still has it.
 */
export function StaffOrderList({ initialFilter = 'PLACED' }: { initialFilter?: StaffOrderFilter }) {
  const session = useSession();
  const t = useTranslations('staffOrders');
  useSessionRedirect('staff');
  if (!session.profile || session.staff !== true || session.signingOut) {
    return session.restoring ? <p role="status" className="muted">{t('loading')}</p> : null;
  }
  return <Queue key={session.generation} initialFilter={initialFilter} />;
}

/**
 * The tab and page live only here (plan D16), so a reload is back on Placed page 1. A tab change clears the rows; a page
 * turn keeps them and the pager mounted, so keyboard focus is kept. Only the answer for the last request is shown.
 * The first tab is `initialFilter` while `useSearchParams` still reports `tab` (it follows a `next/link` navigation, which
 * `window.location` does not, and the bare address a tab change leaves behind); the first tab change makes the address bare.
 */
function Queue({ initialFilter }: { initialFilter: StaffOrderFilter }) {
  const t = useTranslations('staffOrders');
  const locale = useLocale() as Locale;
  const errors = useTranslations('errors');
  const currency = useTranslations('storefront')('currency');
  const { authenticatedFetch } = useSession();
  const named = useSearchParams().has('tab');
  const [query, setQuery] = useState<{ filter: StaffOrderFilter; page: number }>({ filter: named ? initialFilter : 'PLACED', page: 0 });
  const [loaded, setLoaded] = useState<StaffOrderPage | null>(null);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const { pager, markTurn } = usePagerFocus(loaded);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let current = true;
    loadStaffOrderPage({ authenticatedFetch }, query.filter, query.page).then(
      (result) => { if (current) setLoaded(result); },
      (reason: unknown) => { if (current) { setLoaded(null); setFailure(errorMessageKey(reason)); } },
    );
    return () => { current = false; };
  }, [authenticatedFetch, query]);

  function show(filter: StaffOrderFilter) {
    if (named) window.history.replaceState(null, '', '/staff/orders');
    setFailure(null);
    setLoaded(null);
    setQuery({ filter, page: 0 });
  }
  function turn(page: number) {
    markTurn();
    setQuery({ filter: query.filter, page });
  }
  function retry() {
    heading.current?.focus();
    setFailure(null);
    setQuery({ ...query });
  }

  const end = loaded ? loaded.page * loaded.size + loaded.items.length : 0;
  return <>
    <h1 ref={heading} tabIndex={-1}>{t('title')}</h1>
    <div className="pill-tabs" role="group" aria-label={t('filterLabel')}>
      {filters.map((filter) => <button key={filter} type="button" aria-pressed={query.filter === filter}
        onClick={() => show(filter)}>{t(`tabs.${filter}`)}</button>)}
    </div>
    {failure ? <div className="cart-error">
      <Alert tone="danger" focusOnShow>{errors(failure)}</Alert>
      <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
    </div>
      : !loaded ? <p role="status" className="muted">{t('loading')}</p>
      : loaded.totalItems === 0 ? <p className="card card-pad">{t(`empty.${query.filter}`)}</p>
      : <section className="card">
        {loaded.items.length > 0 && <div className="table-wrap"><table className="table">
          <caption className="sr-only">{t(`caption.${query.filter}`)}</caption>
          <thead><tr>
            <th scope="col">{t('colOrder')}</th><th scope="col">{t('colType')}</th><th scope="col">{t('colStatus')}</th>
            <th scope="col">{t('colReview')}</th><th scope="col">{t('colPayment')}</th>
            <th scope="col" className="num">{t('colTotal')}</th>
          </tr></thead>
          <tbody>{loaded.items.map((order) => <tr key={order.id}>
            <td>
              <Link className="orders-link mono strong" href={`/staff/orders/${order.id}`}>{order.trackingNumber}</Link>
              <div className="small muted">{formatDateTime(order.placedAt, locale)}</div>
            </td>
            <td>{t(`type.${order.orderType}`)}</td>
            <td><span className={statusChipClass(order.status)}>{t(`status.${order.status}`)}</span>
              {order.cancellationRequested && <> <span className="chip chip-warn">{t('chip.cancelRequested')}</span></>}</td>
            <td>{!(order.review === 'PENDING' && order.status === 'CANCELLED') && <span className={reviewChipClass(order.review)}>
              {t(`review.${order.review}`)}</span>}</td>
            <td>{t('cod')}</td>
            <td className="num strong">{formatTaka(order.total, currency, locale)}</td>
          </tr>)}</tbody>
        </table></div>}
        <div className="pager" ref={pager}>
          <span aria-live="polite">{loaded.items.length > 0
            ? t('showing', { start: loaded.page * loaded.size + 1, end, total: loaded.totalItems }) : t('emptyPage')}</span>
          <div className="row">
            <button type="button" className="btn btn-secondary" disabled={loaded.page === 0}
              onClick={() => turn(loaded.page - 1)}>{t('previous')}</button>
            <button type="button" className="btn btn-secondary" disabled={end >= loaded.totalItems}
              onClick={() => turn(loaded.page + 1)}>{t('next')}</button>
          </div>
        </div>
      </section>}
  </>;
}
