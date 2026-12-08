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

/** How long the button stays busy after `OPEN` if the tab has not left (navigation stopped or blocked). */
const GATEWAY_WAIT_MS = 10_000;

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
 * sends the tab to the gateway page; the checkout's `pagehide` discards this view, so Back never offers Pay again. If the
 * tab has not left after `GATEWAY_WAIT_MS` (10 s), the button is pressable again with the same key.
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
  const live = useRef(false);
  const reopen = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notice = useRef<HTMLElement>(null);
  // Counts answers, so a repeated outcome (Check again answering VERIFYING again) still moves focus and re-announces.
  const [answers, setAnswers] = useState(0);
  const showsNotice = view.kind === 'verifying' || view.kind === 'inProgress';

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      clearTimeout(reopen.current);
    };
  }, []);

  useEffect(() => {
    if (showsNotice) notice.current?.focus();
  }, [showsNotice, answers]);

  const pay = async () => {
    if (flight.current) return;
    // Once the "don't pay again" notice is shown, only OPEN or a definite PAYMENT_UNAVAILABLE (no session was opened)
    // may replace it: any other Check again outcome keeps the notice (D19).
    const keepNotice = view.kind === 'verifying';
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
      // Leaving the view ends the attempt (D6): a late answer neither opens the gateway nor updates the view.
      if (!live.current) return;
      if (started.attempt.state === 'OPEN') {
        // The button stays busy while the tab leaves for the gateway page. If the tab is still here after a while (Stop,
        // Esc, an unreachable or blocked page), the button is pressable again: the next press resends the same key and
        // body, so it can only replay. Unmounting (including the checkout's `pagehide` discard) clears the timer.
        openGatewayPage(started.attempt.gatewayUrl);
        reopen.current = setTimeout(() => {
          if (!live.current) return;
          flight.current = false;
          setSending(false);
        }, GATEWAY_WAIT_MS);
        return;
      }
      setView({ kind: 'verifying' });
    } catch (reason) {
      if (!live.current) return;
      const code = reason instanceof ApiError ? reason.code : '';
      if (code === 'PAYMENT_UNAVAILABLE') {
        attemptKey.current = null;
        setView({ kind: 'unavailable' });
      } else if (keepNotice) setView({ kind: 'verifying' });
      else if (code === 'PAYMENT_IN_PROGRESS') setView({ kind: 'inProgress' });
      else if (code === 'PAYMENT_CHANGED') setView({ kind: 'changed' });
      else if (isUnknownOutcome(reason)) setView({ kind: 'unreachable' });
      else setView({ kind: 'refused', message: errorMessageKey(reason) });
    }
    flight.current = false;
    setSending(false);
    setAnswers((count) => count + 1);
  };

  const actorLink = guest
    ? <Link className="btn btn-secondary" href="/track">{t('trackOrder')}</Link>
    : <Link className="btn btn-secondary" href="/account/orders">{t('myOrders')}</Link>;

  if (showsNotice) {
    return (
      <div className="stack-s center">
        <section ref={notice} tabIndex={-1} className="card card-pad center stack-s" aria-labelledby="pay-notice-title"
          aria-describedby="pay-notice-text">
          <h2 id="pay-notice-title" className="mb-0">{t('confirmingPayment')}</h2>
          <p id="pay-notice-text" className="muted mb-0">{t('dontPayAgain')}</p>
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
    // The "Pay ৳X online to complete your order." note shows only while Pay is offered, never beside the notice (D19).
    const amount = formatTaka(total, tStore('currency'));
    return (
      <div className="stack-s">
        <p className="muted center mb-0">{t('payOnlineNote', { total: amount })}</p>
        <button type="button" className="btn btn-primary btn-block" disabled={sending} aria-busy={sending || undefined}
          onClick={() => void pay()}>
          {sending ? t('openingPayment') : t('payNow', { total: amount })}
        </button>
      </div>
    );
  }

  const retry = view.kind === 'unreachable' || view.kind === 'unavailable';
  const message = view.kind === 'refused' ? tErrors(view.message)
    : t(view.kind === 'unreachable' ? 'paymentUnreachable' : view.kind === 'unavailable' ? 'paymentUnavailable' : 'paymentChanged');
  return (
    <div className="stack-s">
      <Alert key={`${view.kind}-${answers}`} tone="danger" focusOnShow>{message}</Alert>
      <div className="row placed-actions">
        {retry
          ? <button type="button" className="btn btn-primary" disabled={sending} aria-busy={sending || undefined}
            onClick={() => void pay()}>{t('retry')}</button>
          : actorLink}
      </div>
    </div>
  );
}
