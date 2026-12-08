'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useOptionalSession } from '../auth/SessionProvider';
import { useAccountCart } from '../cart/accountCartStore';
import { errorMessageKey, type ApiClientOptions, type ErrorMessageKey } from '../lib/api';
import { createAddress, loadAddresses, type AddressBook } from '../lib/addresses';
import { formatTaka } from '../lib/catalog';
import type { CartQuote } from '../lib/cartQuote';
import {
  guestCsrfToken, isUnknownOutcome, sendGuestPasswordEmail, type CheckoutAddress, type PlacementResult,
} from '../lib/checkout';
import { Alert } from '../shell/Alert';
import { PayOnline } from './PayOnline';

type Props = {
  result: PlacementResult;
  guest: boolean;
  /**
   * Account only: the account cart copy when the answer arrived. **View cart** shows once the store holds a newer copy
   * (the reload after the answer) that still has lines.
   */
  cartBefore?: CartQuote | null;
  /** Account only: the address typed for this placement, offered for the address book. Kept only in component state. */
  saveDraft?: CheckoutAddress | null;
  /**
   * Where the guest password email (Ticket 32) and the guest payment start (Ticket 27) are sent (injected by tests, as
   * `CheckoutView`'s); the account payment start goes through the session.
   */
  api?: ApiClientOptions;
};

/**
 * The "Order placed" view (plan §7.3), shown in place of the checkout form. The guest password of a new guest Order
 * lives only in this component's state: it goes when the page is hidden (`pagehide`) and when the view unmounts. An
 * ONLINE Order (new or replayed; a conflict knows no amount) offers **Pay {total} online** as its one primary action.
 */
export function OrderPlaced({ result, guest, cartBefore, saveDraft = null, api }: Props) {
  const t = useTranslations('checkout');
  const tStore = useTranslations('storefront');
  const heading = useRef<HTMLHeadingElement>(null);
  const [password, setPassword] = useState(result.kind === 'placed' ? result.guestPassword : null);
  /** The label of the value copied last, announced as "{label} copied.". */
  const [copied, setCopied] = useState<string | null>(null);
  const store = useAccountCart();

  useEffect(() => {
    heading.current?.focus();
    const forget = () => setPassword(null);
    window.addEventListener('pagehide', forget);
    return () => window.removeEventListener('pagehide', forget);
  }, []);

  const trackingNumber = result.kind === 'conflict' ? result.trackingNumber : result.order.trackingNumber;
  const total = result.kind === 'conflict' ? null : result.order.summary.total;
  const already = result.kind !== 'placed';
  const passwordEmail = result.kind === 'placed' && result.passwordEmail;
  const online = result.kind !== 'conflict' && result.order.paymentMethod === 'ONLINE';
  const viewCart = cartBefore !== undefined && store.cart !== null && store.cart !== cartBefore && store.cart.lines.length > 0;

  // The status line is emptied first so that each copy is announced again, even of the same value.
  const copy = async (value: string, label: string) => {
    setCopied(null);
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch {
      // The value stays on screen as selectable text.
    }
  };
  const copyButton = (value: string, label: string) => (
    <button type="button" className="btn btn-secondary btn-sm" aria-label={t('copyValue', { label })}
      onClick={() => void copy(value, label)}>{t('copy')}</button>
  );

  return (
    <main className="container page narrow-s stack">
      <div className="center">
        <h1 tabIndex={-1} ref={heading}>{t('placed')}</h1>
        {total && !online && <p className="muted">{t('payOnDelivery', { total: formatTaka(total, tStore('currency')) })}</p>}
      </div>
      <section className="secret" aria-labelledby="checkout-secret-title">
        <h2 id="checkout-secret-title" className="secret-title mb-0">{t('saveTheseTitle')}</h2>
        {password && <p className="small muted mt-8 mb-0">{t('shownOnce')}</p>}
        {already && <p className="mt-8 mb-0">{t('alreadyPlaced', { trackingNumber })}</p>}
        {already && guest && <p className="small muted mt-8 mb-0">{t('contactSupport')}</p>}
        {result.kind === 'conflict' && guest && <p className="small muted mt-8 mb-0">{t('cartEmptied')}</p>}
        <div className="small muted mt-16">{t('trackingNumber')}</div>
        <div className="secret-value">
          <code>{trackingNumber}</code>
          {copyButton(trackingNumber, t('trackingNumber'))}
        </div>
        {password && (
          <>
            <div className="small muted">{t('password')}</div>
            <div className="secret-value">
              <code>{password}</code>
              {copyButton(password, t('password'))}
            </div>
            {passwordEmail && <PasswordEmail trackingNumber={trackingNumber} password={password} api={api} />}
          </>
        )}
        <p className="small muted mb-0" aria-live="polite">{copied ? t('copied', { label: copied }) : ''}</p>
      </section>
      {online && total && <PayOnline trackingNumber={trackingNumber} total={total} guest={guest} api={api} />}
      {saveDraft && <SaveAddress draft={saveDraft} />}
      <div className="row placed-actions">
        <Link className={`btn ${online ? 'btn-secondary' : 'btn-primary'}`} href="/">{t('continueShopping')}</Link>
        {!guest && <Link className="btn btn-secondary" href="/account/orders">{t('myOrders')}</Link>}
        {viewCart && <Link className="btn btn-secondary" href="/cart">{t('viewCart')}</Link>}
      </div>
    </main>
  );
}

/** What the last send showed: `uncertain` is a lost or unreadable answer, retried with the same command id. */
type EmailState = 'idle' | 'sent' | 'failed' | 'unknown' | 'uncertain' | 'unavailable';
const emailAlerts = {
  sent: { tone: 'success', key: 'emailSent' },
  failed: { tone: 'warn', key: 'emailFailed' },
  unknown: { tone: 'warn', key: 'emailUnknown' },
  uncertain: { tone: 'warn', key: 'emailUnknown' },
  unavailable: { tone: 'warn', key: 'emailUnavailable' },
} as const;

/**
 * **Email it to me** (Ticket 32 plan D11): shown under the password while it is on screen and the Order may email it.
 * One press sends the Tracking Number and password once to the Order's checkout email; the outcome replaces the button
 * with one alert. FAILED and UNKNOWN offer **Try again** with a new command id, a lost answer with the same id (the
 * API replays it); any refusal ends the offer. The password travels only in the request body.
 */
function PasswordEmail({ trackingNumber, password, api }: { trackingNumber: string; password: string; api?: ApiClientOptions }) {
  const t = useTranslations('checkout');
  const [state, setState] = useState<{ kind: EmailState; attempt: number }>({ kind: 'idle', attempt: 0 });
  const [sending, setSending] = useState(false);
  const flight = useRef(false);
  const commandId = useRef<string | null>(null);

  const send = async () => {
    if (flight.current) return;
    flight.current = true;
    setSending(true);
    let next: EmailState;
    try {
      commandId.current ??= crypto.randomUUID();
      const sent = await sendGuestPasswordEmail(await guestCsrfToken(api),
        { commandId: commandId.current, trackingNumber, password }, api);
      next = sent.outcome === 'SENT' ? 'sent' : sent.outcome === 'FAILED' ? 'failed' : 'unknown';
      commandId.current = null;
    } catch (reason) {
      next = isUnknownOutcome(reason) ? 'uncertain' : 'unavailable';
      if (next === 'unavailable') commandId.current = null;
    } finally {
      flight.current = false;
    }
    setSending(false);
    setState((previous) => ({ kind: next, attempt: previous.attempt + 1 }));
  };

  const alert = state.kind === 'idle' ? null : emailAlerts[state.kind];
  const retryable = state.kind !== 'sent' && state.kind !== 'unavailable';
  return (
    <div className="stack-s">
      {alert && <Alert key={state.attempt} tone={alert.tone} focusOnShow>{t(alert.key)}</Alert>}
      {retryable && (
        <button type="button" className="btn btn-secondary" disabled={sending} aria-busy={sending || undefined}
          onClick={() => void send()}>{t(state.kind === 'idle' ? 'emailAction' : 'retry')}</button>
      )}
    </div>
  );
}

/**
 * The offer to save the Order's typed address (account only): shown when the address book read after the Order has
 * room, with the book's change allowance. A refusal is shown under it; the Order view stays.
 */
function SaveAddress({ draft }: { draft: CheckoutAddress }) {
  const t = useTranslations('checkout');
  const tAddresses = useTranslations('addresses');
  const tErrors = useTranslations('errors');
  const authenticatedFetch = useOptionalSession()?.authenticatedFetch;
  const [book, setBook] = useState<AddressBook | null>(null);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | ErrorMessageKey>('idle');
  const [addressId] = useState(() => crypto.randomUUID());
  const saving = useRef(false);

  useEffect(() => {
    if (!authenticatedFetch) return undefined;
    let current = true;
    loadAddresses({ authenticatedFetch }).then((loaded) => {
      if (current) setBook(loaded);
    }, () => undefined);
    return () => { current = false; };
  }, [authenticatedFetch]);

  if (!authenticatedFetch || !book || book.accountState !== 'ACTIVE' || book.items.length >= book.limit) return null;

  const save = () => {
    if (saving.current) return;
    saving.current = true;
    setState('saving');
    createAddress({ authenticatedFetch }, addressId, { label: null, ...draft, isDefault: false }).then(
      () => setState('saved'),
      (reason: unknown) => setState(errorMessageKey(reason)),
    ).finally(() => { saving.current = false; });
  };

  return (
    <section className="card card-pad stack-s">
      <p className="strong mb-0">{t('saveAddressPrompt')}</p>
      {state !== 'saved' && <p className="small muted mb-0">{tAddresses('changeNotice', book.changeAllowance)}</p>}
      {state === 'saved' && <Alert tone="success">{t('addressSaved')}</Alert>}
      {state !== 'idle' && state !== 'saving' && state !== 'saved' && <Alert tone="danger">{tErrors(state)}</Alert>}
      {state !== 'saved' && (
        <button type="button" className="btn btn-secondary" disabled={state === 'saving'} aria-busy={state === 'saving' || undefined}
          onClick={save}>{t('saveAddress')}</button>
      )}
    </section>
  );
}
