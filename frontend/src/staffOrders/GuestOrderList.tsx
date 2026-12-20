'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { formatDateTime } from '../lib/dateTime';
import { digitHandlers, latinDigits } from '../lib/digits';
import { normalizeTrackingNumber } from '../lib/guestTracking';
import {
  formatGuestMobile, normalizeGuestMobile, searchGuestOrders, type GuestOrderFilters, type GuestOrderPage,
} from '../lib/staffGuestOrders';
import { statusChipClass } from '../lib/staffOrders';
import { Alert } from '../shell/Alert';
import { usePagerFocus } from '../shell/usePagerFocus';

/** `/staff/guest-orders`: find guest Orders by checkout mobile and/or Tracking Number. A session change starts again. */
export function GuestOrderList() {
  const session = useSession();
  const t = useTranslations('staffGuestOrders');
  useSessionRedirect('staff');
  if (!session.profile || session.staff !== true || session.signingOut) {
    return session.restoring ? <p role="status" className="muted">{t('loading')}</p> : null;
  }
  return <Search key={session.generation} />;
}

type Applied = { filters: GuestOrderFilters; page: number };

/**
 * Filters and page live only here (plan D11), so a reload shows the full list and no mobile reaches the address bar. The
 * pager uses the last applied filters, never unsubmitted input; Filter and Clear return to page 1. A page turn keeps the
 * rows and pager mounted, so keyboard focus is kept. Only the answer for the last request is shown.
 */
function Search() {
  const t = useTranslations('staffGuestOrders');
  const locale = useLocale() as Locale;
  const errors = useTranslations('errors');
  const currency = useTranslations('storefront')('currency');
  const { authenticatedFetch } = useSession();
  const [applied, setApplied] = useState<Applied>({ filters: {}, page: 0 });
  const [mobile, setMobile] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [invalid, setInvalid] = useState<{ mobile: boolean; trackingNumber: boolean }>({ mobile: false, trackingNumber: false });
  const [loaded, setLoaded] = useState<GuestOrderPage | null>(null);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const { pager, markTurn } = usePagerFocus(loaded);
  const heading = useRef<HTMLHeadingElement>(null);
  const mobileInput = useRef<HTMLInputElement>(null);
  const trackingInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let current = true;
    searchGuestOrders({ authenticatedFetch }, applied.filters, applied.page).then(
      (result) => { if (current) setLoaded(result); },
      (reason: unknown) => { if (current) { setLoaded(null); setFailure(errorMessageKey(reason)); } },
    );
    return () => { current = false; };
  }, [authenticatedFetch, applied]);

  function apply(filters: GuestOrderFilters) {
    setFailure(null);
    setLoaded(null);
    setApplied({ filters, page: 0 });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const mobileValue = mobile.trim() === '' ? undefined : normalizeGuestMobile(latinDigits(mobile));
    const trackingValue = trackingNumber.trim() === '' ? undefined : normalizeTrackingNumber(latinDigits(trackingNumber));
    const next = { mobile: mobileValue === null, trackingNumber: trackingValue === null };
    setInvalid(next);
    if (next.mobile || next.trackingNumber) {
      (next.mobile ? mobileInput : trackingInput).current?.focus();
      return;
    }
    apply({ ...(mobileValue && { mobile: mobileValue }), ...(trackingValue && { trackingNumber: trackingValue }) });
  }
  function clear() {
    setMobile('');
    setTrackingNumber('');
    setInvalid({ mobile: false, trackingNumber: false });
    apply({});
  }
  function turn(page: number) {
    markTurn();
    setApplied({ filters: applied.filters, page });
  }
  function retry() {
    heading.current?.focus();
    setFailure(null);
    setApplied({ ...applied });
  }

  const end = loaded ? loaded.page * loaded.size + loaded.items.length : 0;
  return <>
    <div>
      <h1 ref={heading} tabIndex={-1}>{t('title')}</h1>
      <p className="muted">{t('intro')}</p>
    </div>
    <section className="card">
      <form className="toolbar" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="guest-orders-mobile">{t('mobileLabel')}</label>
          <input id="guest-orders-mobile" ref={mobileInput} className="input" type="text" inputMode="tel" autoComplete="off"
            placeholder={t('mobilePlaceholder')} value={mobile} aria-invalid={invalid.mobile}
            aria-describedby={invalid.mobile ? 'guest-orders-mobile-error' : undefined}
            {...digitHandlers(setMobile)} />
          {invalid.mobile && <span id="guest-orders-mobile-error" className="field-error">{t('mobileError')}</span>}
        </div>
        <div className="field">
          <label htmlFor="guest-orders-tracking">{t('trackingLabel')}</label>
          <input id="guest-orders-tracking" ref={trackingInput} className="input mono" type="text" autoComplete="off"
            placeholder={t('trackingPlaceholder')} value={trackingNumber} aria-invalid={invalid.trackingNumber}
            aria-describedby={invalid.trackingNumber ? 'guest-orders-tracking-error' : undefined}
            {...digitHandlers(setTrackingNumber)} />
          {invalid.trackingNumber && <span id="guest-orders-tracking-error" className="field-error">{t('trackingError')}</span>}
        </div>
        <button type="submit" className="btn btn-primary">{t('filter')}</button>
        <button type="button" className="btn btn-secondary" onClick={clear}>{t('clear')}</button>
      </form>
      <p className="small muted card-pad">{t('noAccountOrders')}</p>
      {failure ? <div className="cart-error">
        <Alert tone="danger" focusOnShow>{errors(failure)}</Alert>
        <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
      </div>
        : !loaded ? <p role="status" className="muted card-pad">{t('loading')}</p>
        : loaded.totalItems === 0 ? <p className="card-pad">{t('empty')}</p>
        : <>
          {loaded.items.length > 0 && <div className="table-wrap"><table className="table">
            <caption className="sr-only">{t('caption')}</caption>
            <thead><tr>
              <th scope="col">{t('colTracking')}</th><th scope="col">{t('colRecipient')}</th>
              <th scope="col">{t('colMobile')}</th><th scope="col">{t('colStatus')}</th>
              <th scope="col" className="num">{t('colTotal')}</th>
            </tr></thead>
            <tbody>{loaded.items.map((order) => <tr key={order.id}>
              <td>
                <Link className="orders-link mono strong" href={`/staff/orders/${order.id}`}>{order.trackingNumber}</Link>
                <div className="small muted">{formatDateTime(order.placedAt, locale)}</div>
              </td>
              <td>{order.recipientName}</td>
              <td>{formatGuestMobile(order.mobile)}</td>
              <td><span className={statusChipClass(order.status)}>{t(`status.${order.status}`)}</span></td>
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
        </>}
    </section>
  </>;
}
