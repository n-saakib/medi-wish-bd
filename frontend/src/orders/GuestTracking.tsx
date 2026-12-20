'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { digitHandlers, latinDigits } from '../lib/digits';
import {
  cancelTrackedOrder, endTrackedOrder, isGuestPasswordInput, loadTrackedOrder, lookupGuestOrder, normalizeTrackingNumber,
  requestTrackedRefund, type LookupOutcome, type TrackedOrderResult,
} from '../lib/guestTracking';
import type { TrackedOrder } from '../lib/orders';
import { csrfToken } from '../lib/session';
import { Alert } from '../shell/Alert';
import { CancelOrder } from './CancelOrder';
import { OrderSnapshot } from './OrderDetail';
import { RefundPanel, type RefundGateway } from './RefundPanel';

/** The tracked Order's refund calls: the submit carries the CSRF token, and both end on a lost access cookie (`401`). */
const refundGateway: RefundGateway<TrackedOrder> = {
  submit: async (reason) => requestTrackedRefund(await csrfToken(), reason),
  reload: () => loadTrackedOrder(),
};

/** Whether the component is still mounted, so an answer that arrives after the user left does not navigate. */
function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return mounted;
}

/** `/track`: the lookup form; a match opens `/track/order`. Nothing identifying ever enters the URL. */
export function TrackOrder() {
  const router = useRouter();
  return <TrackForm onTracked={() => router.push('/track/order')} />;
}

type Refusal = Exclude<LookupOutcome, 'opened'> | 'unavailable';
type Field = 'trackingNumber' | 'password';

/**
 * The Tracking Number and password form (design `track-order.html`). It checks the shape first and sends nothing for a
 * bad one; a match calls `onTracked`, unless the form has unmounted meanwhile. A mismatch keeps the Tracking Number and clears the password. `method="post"`
 * and nameless inputs keep a submit before hydration from putting anything in the URL or the request.
 */
function TrackForm({ notice = false, onTracked }: { notice?: boolean; onTracked: () => void }) {
  const t = useTranslations('tracking');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [password, setPassword] = useState('');
  const [invalid, setInvalid] = useState<Field[]>([]);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const trackingNumberInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const mounted = useMounted();
  useEffect(() => heading.current?.focus(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    setRefusal(null);
    const bad: Field[] = [];
    if (normalizeTrackingNumber(latinDigits(trackingNumber)) === null) bad.push('trackingNumber');
    if (!isGuestPasswordInput(password)) bad.push('password');
    setInvalid(bad);
    if (bad.length > 0) {
      (bad[0] === 'trackingNumber' ? trackingNumberInput : passwordInput).current?.focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    let outcome: LookupOutcome | 'unavailable';
    try {
      outcome = await lookupGuestOrder(await csrfToken(), { trackingNumber: latinDigits(trackingNumber), password });
    } catch {
      outcome = 'unavailable';
    }
    if (!mounted.current) return;
    if (outcome === 'opened') {
      onTracked();
      return;
    }
    if (outcome === 'mismatch') setPassword('');
    setRefusal(outcome);
    sending.current = false;
    setBusy(false);
  }

  function field(name: Field, label: string, input: React.InputHTMLAttributes<HTMLInputElement>,
    ref: React.RefObject<HTMLInputElement | null>, value: string, setValue: (value: string) => void) {
    const id = `track-${name}`;
    const error = invalid.includes(name);
    const update = (next: string) => { setValue(next); setInvalid((current) => current.filter((item) => item !== name)); };
    // Only the Tracking Number accepts Bengali digits; the password is never altered.
    const handlers = name === 'trackingNumber' ? digitHandlers(update)
      : { onChange: (event: React.ChangeEvent<HTMLInputElement>) => update(event.target.value) };
    return <div className="field">
      <label htmlFor={id}>{label}</label>
      <input ref={ref} id={id} className="input mono" autoComplete="off" maxLength={20} {...input} value={value}
        aria-invalid={error || undefined} aria-describedby={error ? `${id}-error` : undefined}
        {...handlers} />
      {error && <p id={`${id}-error`} className="error-text" role="alert">
        {t(name === 'trackingNumber' ? 'trackingNumberInvalid' : 'passwordInvalid')}
      </p>}
    </div>;
  }

  return <div className="narrow-s">
    <h1 ref={heading} tabIndex={-1}>{t('title')}</h1>
    {notice && <Alert tone="info">{t('accessEnded')}</Alert>}
    <form className="stack mt-16" method="post" noValidate onSubmit={submit}>
      {refusal === 'limited'
        ? <Alert tone="warn" icon="clock" urgent focusOnShow>{t('tooManyAttempts')}</Alert>
        : refusal && <Alert tone="danger" focusOnShow>{t(refusal)}</Alert>}
      {field('trackingNumber', t('trackingNumberLabel'), {
        autoCapitalize: 'characters', spellCheck: false, placeholder: t('trackingNumberPlaceholder'),
      }, trackingNumberInput, trackingNumber, setTrackingNumber)}
      {field('password', t('passwordLabel'), { type: 'password' }, passwordInput, password, setPassword)}
      <button className="btn btn-primary btn-block" type="submit" disabled={busy} aria-busy={busy || undefined}>
        {busy ? t('submitting') : t('submit')}
      </button>
      <p className="center small muted mb-0">{t('lostPassword')}</p>
    </form>
    <p className="center small muted mt-24">
      {t.rich('signedInPrompt', { link: (chunks) => <Link href="/account/orders">{chunks}</Link> })}
    </p>
  </div>;
}

/**
 * `/track/order`: the Order this browser's access cookie opens, read on every arrival (reload, Back and Forward).
 * Without access the form shows in place with a notice, and a match reloads the Order here. **Track another order**
 * ends access and leaves only after the API confirms it, and only while the view is still shown.
 */
export function TrackedOrderView() {
  const t = useTranslations('tracking');
  const detail = useTranslations('orders');
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<TrackedOrderResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endFailed, setEndFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const mounted = useMounted();

  useEffect(() => {
    let current = true;
    loadTrackedOrder().then(
      (loaded) => { if (current) setResult(loaded); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [attempt]);

  function reload() {
    heading.current?.focus();
    setFailed(false);
    setResult(null);
    setAttempt((value) => value + 1);
  }

  async function trackAnother() {
    setEnding(true);
    setEndFailed(false);
    try {
      await endTrackedOrder(await csrfToken());
      if (mounted.current) router.push('/track');
    } catch {
      setEndFailed(true);
      setEnding(false);
    }
  }

  if (result?.kind === 'noAccess') return <TrackForm notice onTracked={reload} />;
  if (failed || !result) return <div className="narrow stack">
    <h1 ref={heading} tabIndex={-1}>{detail('detailTitle')}</h1>
    {failed ? <div className="cart-error">
      <Alert tone="danger" focusOnShow>{t('unavailable')}</Alert>
      <button type="button" className="btn btn-secondary" onClick={reload}>{t('retry')}</button>
    </div> : <p role="status" className="muted">{t('loading')}</p>}
  </div>;
  const found = (loaded: TrackedOrderResult) => (loaded.kind === 'found' ? loaded.order : null);
  return <div className="narrow stack">
    <CancelOrder<TrackedOrder>
      option={result.order.cancellation} focusHeading={() => heading.current?.focus()}
      send={async () => found(await cancelTrackedOrder(await csrfToken()))}
      reload={async () => found(await loadTrackedOrder())}
      onOrder={(order) => setResult(order ? { kind: 'found', order } : { kind: 'noAccess' })}>
      {(slots) => <OrderSnapshot order={result.order} focusHeading headingRef={heading} {...slots} refund={<RefundPanel
        payment={result.order.payment} gateway={refundGateway} onOrder={(order) => setResult({ kind: 'found', order })}
        onGone={() => setResult({ kind: 'noAccess' })} />} />}
    </CancelOrder>
    {endFailed && <Alert tone="danger" focusOnShow>{t('unavailable')}</Alert>}
    <div>
      <button type="button" className="btn btn-secondary" disabled={ending} onClick={() => void trackAnother()}>
        {t('trackAnother')}
      </button>
    </div>
  </div>;
}
