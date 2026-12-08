'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useOptionalSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ApiClientOptions, type ErrorMessageKey } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import {
  isUnknownOutcome, openGatewayPage, startAccountPayment, startGuestPayment, type PaymentStart,
} from '../lib/checkout';
import { createSessionClient, csrfToken } from '../lib/session';
import { Alert } from '../shell/Alert';

type Props = {
  trackingNumber: string;
  /** The Order total shown, sent as `expectedAmount`. */
  total: string;
  guest: boolean;
  api?: ApiClientOptions;
};

/**
 * What the view shows after a press (Ticket 27 plan §7.2): the Pay button, the "don't pay again" notice (`verifying`
 * with **Check again**, `inProgress` without), or a message with **Try again** (`unreachable`: same key;
 * `unavailable`: a new key) or with the actor's link (`changed`, or another refusal's `errors` message).
 */
type View =
  | { kind: 'pay' | 'verifying' | 'inProgress' | 'unreachable' | 'unavailable' | 'changed' }
  | { kind: 'refused'; message: ErrorMessageKey };

/**
 * **Pay {total} online** on the "Order placed" view of an ONLINE Order. The first press mints an `attemptKey`, held only
 * in this component; every resend (Try again, Check again) sends the same key and body, so it can only replay. Only
 * `PAYMENT_UNAVAILABLE` (no session was opened) drops the key, so the next press starts a new attempt. An `OPEN` answer
 * sends the tab to the gateway page; the checkout's `pagehide` discards this view, so Back never offers Pay again.
 */
export function PayOnline({ trackingNumber, total, guest, api }: Props) {
  const t = useTranslations('checkout');
  const tStore = useTranslations('storefront');
  const tErrors = useTranslations('errors');
  const authenticatedFetch = useOptionalSession()?.authenticatedFetch;
  const [view, setView] = useState<View>({ kind: 'pay' });
  const [sending, setSending] = useState(false);
  const attemptKey = useRef<string | null>(null);
  const flight = useRef(false);
  const notice = useRef<HTMLElement>(null);
  const showsNotice = view.kind === 'verifying' || view.kind === 'inProgress';

  useEffect(() => {
    if (showsNotice) notice.current?.focus();
  }, [showsNotice]);

  const pay = async () => {
    if (flight.current) return;
    flight.current = true;
    setSending(true);
    try {
      attemptKey.current ??= crypto.randomUUID();
      const body = { trackingNumber, attemptKey: attemptKey.current, expectedAmount: total };
      let started: PaymentStart;
      if (guest) {
        const token = await (api ? createSessionClient(api).csrfToken() : csrfToken());
        started = await startGuestPayment(token, body, api);
      } else {
        started = await startAccountPayment({ authenticatedFetch: authenticatedFetch! }, body);
      }
      if (started.attempt.state === 'OPEN') {
        // The button stays busy while the tab leaves for the gateway page.
        openGatewayPage(started.attempt.gatewayUrl);
        return;
      }
      setView({ kind: 'verifying' });
    } catch (reason) {
      const code = reason instanceof ApiError ? reason.code : '';
      if (code === 'PAYMENT_UNAVAILABLE') {
        attemptKey.current = null;
        setView({ kind: 'unavailable' });
      } else if (code === 'PAYMENT_IN_PROGRESS') setView({ kind: 'inProgress' });
      else if (code === 'PAYMENT_CHANGED') setView({ kind: 'changed' });
      else if (isUnknownOutcome(reason)) setView({ kind: 'unreachable' });
      else setView({ kind: 'refused', message: errorMessageKey(reason) });
    }
    flight.current = false;
    setSending(false);
  };

  const actorLink = guest
    ? <Link className="btn btn-secondary" href="/track">{t('trackOrder')}</Link>
    : <Link className="btn btn-secondary" href="/account/orders">{t('myOrders')}</Link>;

  if (showsNotice) {
    return (
      <div className="stack-s center">
        <section ref={notice} tabIndex={-1} className="card card-pad center stack-s" aria-labelledby="pay-notice-title">
          <h2 id="pay-notice-title" className="mb-0">{t('confirmingPayment')}</h2>
          <p className="muted mb-0">{t('dontPayAgain')}</p>
          <div>{actorLink}</div>
        </section>
        {view.kind === 'verifying' && (
          <div>
            <button type="button" className="btn btn-ghost" disabled={sending} aria-busy={sending || undefined}
              onClick={() => void pay()}>{t('checkAgain')}</button>
          </div>
        )}
      </div>
    );
  }

  if (view.kind === 'pay') {
    return (
      <button type="button" className="btn btn-primary btn-block" disabled={sending} aria-busy={sending || undefined}
        onClick={() => void pay()}>
        {sending ? t('openingPayment') : t('payNow', { total: formatTaka(total, tStore('currency')) })}
      </button>
    );
  }

  const retry = view.kind === 'unreachable' || view.kind === 'unavailable';
  const message = view.kind === 'refused' ? tErrors(view.message)
    : t(view.kind === 'unreachable' ? 'paymentUnreachable' : view.kind === 'unavailable' ? 'paymentUnavailable' : 'paymentChanged');
  return (
    <div className="stack-s">
      <Alert key={view.kind} tone="danger" focusOnShow>{message}</Alert>
      <div className="row placed-actions">
        {retry
          ? <button type="button" className="btn btn-primary" disabled={sending} aria-busy={sending || undefined}
            onClick={() => void pay()}>{t('retry')}</button>
          : actorLink}
      </div>
    </div>
  );
}
