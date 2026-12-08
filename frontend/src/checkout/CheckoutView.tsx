'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useOptionalSession } from '../auth/SessionProvider';
import { readAccountCart, reloadAccountCart, useAccountCart } from '../cart/accountCartStore';
import { clearCart, useCart } from '../cart/cartStore';
import { loadAddresses, type AddressBook } from '../lib/addresses';
import { ApiError, type ApiClientOptions } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { requestCartQuote, type CartQuote, type QuoteRequestLine } from '../lib/cartQuote';
import {
  checkoutTotal, guestCsrfToken, isUnknownOutcome, loadGuestCheckoutOptions, openGuestCheckout, placeAccountOrder,
  placeGuestOrder, type CheckoutAddress, type PaymentMethod, type PlacementBody, type PlacementResult,
} from '../lib/checkout';
import { isProfileEmail } from '../lib/identifiers';
import { Alert } from '../shell/Alert';
import { OrderPlaced } from './OrderPlaced';
import { clearPlacementId, readPlacementId, storePlacementId } from './placementAttempt';
import { useDeliveryFee } from './useDeliveryFee';

/** The recipient fields and their limits, as the address book (`AddressDialog.tsx`). */
const limits = { recipientName: 100, mobile: 11, addressLine: 200, city: 60 } as const;
type Field = keyof typeof limits;
const fieldNames = Object.keys(limits) as Field[];
const autoComplete: Record<Field, string> = {
  recipientName: 'name', mobile: 'tel-national', addressLine: 'street-address', city: 'address-level2',
};
const blankAddress: CheckoutAddress = { recipientName: '', mobile: '', addressLine: '', city: '' };
const newAddress = 'new';

function trim(value: string): string {
  return value.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '');
}

/** The fields the API would refuse: blank, too long, control characters, or a mobile that is not 11 ASCII digits. */
function invalidFields(address: CheckoutAddress): Field[] {
  return fieldNames.filter((field) => {
    const value = trim(address[field]);
    return /[\p{Cc}\p{Zl}\p{Zp}]/u.test(address[field]) || !value || value.length > limits[field]
      || (field === 'mobile' && !/^[0-9]{11}$/.test(value));
  });
}

/** What the Summary shows; frozen with the request while it is in flight or its outcome is unknown. */
type Totals = { count: number; items: string; saving: string; fee: string; total: string };
/** A pressed Place order: the body without its id, what was shown, and the typed address (account save prompt). */
type Prepared = { request: Omit<PlacementBody, 'placementId'>; totals: Totals; typed: CheckoutAddress | null };
type Phase = 'idle' | 'sending' | 'unknown';
type Notice =
  | { kind: 'changed'; from: CartQuote | null }
  | { kind: 'checkDetails' | 'failed' | 'closing' };
type Placed = { result: PlacementResult; cartBefore?: CartQuote | null; typed: CheckoutAddress | null };

/**
 * The `/checkout` page (Ticket 25, plan §7.2). While the session restores, the mode is not known yet and only the
 * loading state shows; then a guest checks out the tab's cart and a signed-in User the account cart. A session change
 * (sign-in, sign-out, expiry) starts the form again: no typed value, lock or confirmation survives it.
 */
export function CheckoutView({ api }: { api?: ApiClientOptions }) {
  const session = useOptionalSession();
  if (session?.restoring) return <CheckoutLoading />;
  const account = session !== null && session.profile !== null && !session.signingOut;
  const generation = session?.generation ?? 0;
  return <Checkout key={`${account ? 'account' : 'guest'}:${generation}`} account={account} generation={generation} api={api} />;
}

function CheckoutLoading() {
  const t = useTranslations('checkout');
  const tCart = useTranslations('cart');
  return (
    <main className="container page">
      <h1>{t('title')}</h1>
      <p className="muted" aria-busy="true">{tCart('loading')}</p>
    </main>
  );
}

function Checkout({ account, generation, api }: { account: boolean; generation: number; api?: ApiClientOptions }) {
  const t = useTranslations('checkout');
  const tStore = useTranslations('storefront');
  const tAddresses = useTranslations('addresses');
  const tErrors = useTranslations('errors');
  const authenticatedFetch = useOptionalSession()?.authenticatedFetch;
  const guestLines = useCart();
  const store = useAccountCart();
  const baseUrl = api?.baseUrl;
  const fetcher = api?.fetch;

  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [guestQuote, setGuestQuote] = useState<{ key: string; attempt: number; quote: CartQuote | null; failed: boolean } | null>(null);
  const latestGuestQuote = useRef<CartQuote | null>(null);
  const [bookAttempt, setBookAttempt] = useState(0);
  const [book, setBook] = useState<{ attempt: number; book: AddressBook | null; failed: boolean } | null>(null);
  const [address, setAddress] = useState<CheckoutAddress>(blankAddress);
  const [invalid, setInvalid] = useState<Field[]>([]);
  /** Ticket 32: whether the guest form offers the optional email (only after the options read answers on). */
  const [emailOffered, setEmailOffered] = useState(false);
  const [email, setEmail] = useState('');
  const [emailInvalid, setEmailInvalid] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethod>('COD');
  const [phase, setPhase] = useState<Phase>('idle');
  const [frozen, setFrozen] = useState<Prepared | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const flight = useRef(false);
  const sent = useRef<{ prepared: Prepared; body: PlacementBody } | null>(null);

  // ── The cart: the tab's lines priced by the quote (guest) or the account cart store (account).
  const requestKey = !account && guestLines && guestLines.length > 0
    ? JSON.stringify(guestLines.map(({ productId, quantity }) => ({ productId, quantity }))) : '';
  useEffect(() => {
    if (requestKey === '') return undefined;
    const requested = JSON.parse(requestKey) as QuoteRequestLine[];
    let current = true;
    const controller = new AbortController();
    requestCartQuote(requested, controller.signal, { baseUrl, fetch: fetcher }).then((quote) => {
      if (!current) return;
      latestGuestQuote.current = quote;
      setGuestQuote({ key: requestKey, attempt: quoteAttempt, quote, failed: false });
    }, () => {
      if (current) setGuestQuote((previous) => ({ key: requestKey, attempt: quoteAttempt, quote: previous?.quote ?? null, failed: true }));
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, [requestKey, quoteAttempt, baseUrl, fetcher]);

  const current = store.generation === generation;
  const sameLines = guestQuote !== null && guestQuote.key === requestKey;
  const quote = account
    ? (current && store.status === 'ready' ? store.cart : null)
    : (sameLines && !(guestQuote.failed && guestQuote.attempt === quoteAttempt) ? guestQuote.quote : null);
  const cartFailed = account ? current && store.status === 'failed'
    : sameLines && guestQuote.failed && guestQuote.attempt === quoteAttempt;
  const lineCount = account ? (current && store.status === 'ready' ? store.cart?.lines.length ?? null : null) : guestLines?.length ?? null;
  const storeClosing = account && current && store.closing;

  const fee = useDeliveryFee(api, lineCount !== null && lineCount > 0);

  // ── Ticket 32: a guest checkout asks once whether to offer the optional email; a failed read keeps it hidden.
  useEffect(() => {
    if (account) return undefined;
    let live = true;
    const controller = new AbortController();
    loadGuestCheckoutOptions(controller.signal, { baseUrl, fetch: fetcher }).then((options) => {
      if (live) setEmailOffered(options.passwordEmail);
    }, () => undefined);
    return () => {
      live = false;
      controller.abort();
    };
  }, [account, baseUrl, fetcher]);

  // ── The address book (account): not needed, and not read, while the account is closing.
  const wantBook = account && current && store.status === 'ready' && !store.closing;
  useEffect(() => {
    if (!wantBook || !authenticatedFetch) return undefined;
    let live = true;
    loadAddresses({ authenticatedFetch }).then((loaded) => {
      if (live) setBook({ attempt: bookAttempt, book: loaded, failed: false });
    }, () => {
      if (live) setBook((previous) => ({ attempt: bookAttempt, book: previous?.book ?? null, failed: true }));
    });
    return () => { live = false; };
  }, [wantBook, authenticatedFetch, bookAttempt]);
  const bookFailed = book !== null && book.failed && book.attempt === bookAttempt;
  const items = book?.book?.items ?? [];

  // ── Leaving the page discards the confirmation and its secret.
  useEffect(() => {
    const forget = () => setPlaced(null);
    window.addEventListener('pagehide', forget);
    return () => window.removeEventListener('pagehide', forget);
  }, []);

  const taka = (amount: string) => formatTaka(amount, tStore('currency'));

  if (placed) {
    return <OrderPlaced result={placed.result} guest={!account} cartBefore={account ? placed.cartBefore ?? null : undefined}
      saveDraft={placed.typed} api={api} />;
  }

  const locked = phase !== 'idle';
  const closing = storeClosing || notice?.kind === 'closing';
  if (!locked) {
    if (lineCount === 0) return <EmptyCheckout />;
    if (cartFailed || fee.failed || bookFailed) {
      const retry = () => {
        if (cartFailed) {
          if (account) reloadAccountCart();
          else setQuoteAttempt((value) => value + 1);
        }
        if (fee.failed) fee.reload();
        if (bookFailed) setBookAttempt((value) => value + 1);
      };
      return (
        <main className="container page">
          <h1>{t('title')}</h1>
          <div className="cart-error">
            <Alert tone="danger">{t('loadFailed')}</Alert>
            <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
          </div>
        </main>
      );
    }
    if (!quote || fee.fee === null || (wantBook && !book?.book)) return <CheckoutLoading />;
  }

  // Saved addresses: the chosen one, else the default; New address when there are none.
  const selected = choice !== null && (choice === newAddress || items.some((item) => item.id === choice))
    ? choice : items.find((item) => item.isDefault)?.id ?? newAddress;
  const manual = !account || selected === newAddress;
  const unavailable = !locked && quote !== null && quote.lines.some((line) => line.status === 'UNAVAILABLE');

  const live: Totals | null = quote && fee.fee !== null ? {
    count: quote.lines.reduce((sum, line) => sum + (line.status === 'AVAILABLE' ? line.quantity : 0), 0),
    items: quote.summary.items, saving: quote.summary.saving, fee: fee.fee, total: checkoutTotal(quote.summary.items, fee.fee),
  } : null;
  const totals = locked ? frozen!.totals : live!;
  // After `CHECKOUT_CHANGED`, the alert and Place order wait for the fee and a guest's re-quote (not the account cart: §12).
  const refreshing = notice?.kind === 'changed' && (fee.loading || (!account && guestQuote?.attempt !== quoteAttempt));
  const blocked = locked || closing || unavailable || refreshing || totals.count === 0;

  const place = async (prepared: Prepared | null) => {
    if (flight.current) return;
    flight.current = true;
    const retry = prepared === null;
    const submission = prepared ?? sent.current!.prepared;
    setFrozen(submission);
    setPhase('sending');
    setNotice(null);
    const options = { baseUrl, fetch: fetcher };
    const guestToken = () => guestCsrfToken(api ? options : undefined);
    try {
      let body = sent.current?.body ?? null;
      let token: string | null = null;
      if (!retry) {
        const mode = account ? 'account' : 'guest';
        let placementId = readPlacementId(mode);
        if (placementId === null) {
          const minted = crypto.randomUUID();
          if (account) storePlacementId('account', minted);
          else {
            try {
              token = await guestToken();
              await openGuestCheckout(token, options);
            } catch {
              // Nothing was placed: the new id is forgotten and the next press binds again.
              setFrozen(null);
              setPhase('idle');
              setNotice({ kind: 'failed' });
              return;
            }
            storePlacementId('guest', minted);
          }
          placementId = minted;
        }
        body = { placementId, ...submission.request } as PlacementBody;
        // Read before the request counts as sent: a failed CSRF read sends nothing, so it locks nothing.
        if (!account && token === null) token = await guestToken();
        sent.current = { prepared: submission, body };
      }
      const result = account
        ? await placeAccountOrder({ authenticatedFetch: authenticatedFetch! }, body!)
        : await placeGuestOrder(token ?? await guestToken(), body!, options);
      clearPlacementId(body!.placementId);
      let cartBefore: CartQuote | null = null;
      if (account) {
        cartBefore = readAccountCart().cart;
        reloadAccountCart();
      } else clearCart();
      sent.current = null;
      setFrozen(null);
      setPhase('idle');
      setPlaced({ result, cartBefore, typed: account ? submission.typed : null });
    } catch (reason) {
      if (sent.current === null) {
        // It failed before a request was built (e.g. no `crypto.randomUUID`): nothing was sent, so nothing is locked.
        setFrozen(null);
        setPhase('idle');
        setNotice({ kind: 'failed' });
        return;
      }
      const status = reason instanceof ApiError ? reason.status : 0;
      if (account && status === 401) {
        // The session's expiry path takes over: the form starts again for the next session; the record stays.
        sent.current = null;
        setFrozen(null);
        setPhase('idle');
        return;
      }
      // Only an answer that proves whether an Order exists ends an unknown outcome; a guest 403 on Try again does not.
      if (isUnknownOutcome(reason) || (retry && ![400, 404, 409].includes(status))) {
        setPhase('unknown');
        return;
      }
      const answered = sent.current.body.placementId;
      sent.current = null;
      setFrozen(null);
      setPhase('idle');
      const code = reason instanceof ApiError ? reason.code : '';
      if (!account && status === 403) {
        clearPlacementId(answered);
        setNotice({ kind: 'failed' });
      } else if (code === 'CHECKOUT_CHANGED') {
        setNotice({ kind: 'changed', from: account ? readAccountCart().cart : latestGuestQuote.current });
        if (account) reloadAccountCart();
        else setQuoteAttempt((value) => value + 1);
        fee.reload();
      } else if (code === 'ACCOUNT_CLOSING') {
        setNotice({ kind: 'closing' });
      } else if (account && status === 404) {
        setChoice(null);
        setBookAttempt((value) => value + 1);
        setNotice({ kind: 'checkDetails' });
      } else setNotice({ kind: status === 400 ? 'checkDetails' : 'failed' });
    } finally {
      flight.current = false;
    }
  };

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (flight.current || blocked || !quote) return;
    const typed = manual ? address : null;
    const guestEmail = !account && emailOffered ? trim(email) : '';
    const badEmail = guestEmail !== '' && !isProfileEmail(guestEmail);
    if (typed) {
      const fields = invalidFields(typed);
      setInvalid(fields);
      setEmailInvalid(badEmail);
      if (fields.length > 0 || badEmail) {
        document.getElementById(fields.length > 0 ? `checkout-${fields[0]}` : 'checkout-email')?.focus();
        return;
      }
    }
    const trimmed = typed && {
      recipientName: trim(typed.recipientName), mobile: trim(typed.mobile), addressLine: trim(typed.addressLine), city: trim(typed.city),
    };
    const lines = quote.lines.map(({ productId, quantity }) => ({ productId, quantity }));
    const request = trimmed
      ? { paymentMethod: method, lines, address: trimmed, expectedTotal: totals.total,
        ...(guestEmail === '' ? {} : { email: guestEmail }) }
      : { paymentMethod: method, lines, savedAddressId: selected, expectedTotal: totals.total };
    void place({ request, totals, typed: trimmed });
  };

  const alerts: ReactNode[] = [];
  if (phase === 'unknown' || notice?.kind === 'failed') {
    alerts.push(
      <div key="failed" className="cart-error">
        <Alert tone="danger">{t('failed')}</Alert>
        <button type="button" className="btn btn-secondary" onClick={() => (phase === 'unknown' ? void place(null) : submit())}>
          {t('retry')}
        </button>
      </div>,
    );
  }
  if (!locked) {
    if (closing) alerts.push(<Alert key="closing" tone="danger">{t('closing')}</Alert>);
    if (notice?.kind === 'checkDetails') alerts.push(<Alert key="details" tone="danger">{tErrors('checkDetails')}</Alert>);
    if (notice?.kind === 'changed' && !refreshing && quote !== notice.from && live) {
      alerts.push(<Alert key="changed" tone="warn">{t('changed', { total: taka(live.total) })}</Alert>);
    }
    if (unavailable) {
      alerts.push(
        <Alert key="unavailable" tone="warn">
          {t.rich('emptyUnavailable', { link: (chunks) => <Link href="/cart">{chunks}</Link> })}
        </Alert>,
      );
    }
  }

  const sending = phase === 'sending';
  return (
    <main className="container page">
      <div className="row-between checkout-head">
        <h1 className="mb-0">{t('title')}</h1>
        {!account && (
          <p className="small muted mb-0">{t.rich('signInPrompt', { link: (chunks) => <Link href="/sign-in">{chunks}</Link> })}</p>
        )}
      </div>
      {alerts.length > 0 && <div className="checkout-alerts">{alerts}</div>}
      <div className="split">
        <form id="checkout-form" className="stack" noValidate onSubmit={submit}>
          <section className="card card-pad" aria-labelledby="checkout-delivery">
            <h2 id="checkout-delivery" className="card-title">{t('delivery')}</h2>
            {account && items.length > 0 && (
              <div className="stack-s" role="radiogroup" aria-labelledby="checkout-delivery">
                {items.map((item) => (
                  <label key={item.id} className={`choice${selected === item.id ? ' is-selected' : ''}`}>
                    <input type="radio" name="checkout-address" value={item.id} checked={selected === item.id} disabled={locked}
                      onChange={() => setChoice(item.id)} />
                    <span className="choice-text">{item.label && <><strong>{item.label}</strong> · </>}{item.addressLine}</span>
                  </label>
                ))}
                <label className={`choice${selected === newAddress ? ' is-selected' : ''}`}>
                  <input type="radio" name="checkout-address" value={newAddress} checked={selected === newAddress} disabled={locked}
                    onChange={() => setChoice(newAddress)} />
                  <span><strong>{t('newAddress')}</strong></span>
                </label>
              </div>
            )}
            {manual && (
              <div className={`form-grid${account && items.length > 0 ? ' mt-16' : ''}`}>
                {fieldNames.map((field) => (
                  <div key={field} className={`field${field === 'addressLine' ? ' full' : ''}`}>
                    <label htmlFor={`checkout-${field}`}>{tAddresses(field)}</label>
                    <input id={`checkout-${field}`} className="input" type={field === 'mobile' ? 'tel' : 'text'}
                      inputMode={field === 'mobile' ? 'numeric' : undefined} autoComplete={autoComplete[field]}
                      placeholder={field === 'addressLine' ? tAddresses('addressLinePlaceholder') : undefined}
                      maxLength={limits[field]} value={address[field]} disabled={locked}
                      aria-invalid={invalid.includes(field) || undefined}
                      aria-describedby={invalid.includes(field) ? `checkout-${field}-error` : undefined}
                      onChange={(event) => {
                        const value = event.target.value;
                        setAddress((previous) => ({ ...previous, [field]: value }));
                        setInvalid((previous) => previous.filter((name) => name !== field));
                      }} />
                    {invalid.includes(field) && (
                      <p id={`checkout-${field}-error`} className="error-text mb-0" role="alert">{tAddresses('fieldInvalid')}</p>
                    )}
                  </div>
                ))}
                {!account && emailOffered && (
                  <div className="field">
                    <label htmlFor="checkout-email">{t('email')}</label>
                    <input id="checkout-email" className="input" type="email" autoComplete="email" value={email}
                      disabled={locked} aria-invalid={emailInvalid || undefined}
                      aria-describedby={emailInvalid ? 'checkout-email-hint checkout-email-error' : 'checkout-email-hint'}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        setEmailInvalid(false);
                      }} />
                    <p id="checkout-email-hint" className="hint mb-0">{t('emailHint')}</p>
                    {emailInvalid && (
                      <p id="checkout-email-error" className="error-text mb-0" role="alert">{tAddresses('fieldInvalid')}</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
          <section className="card card-pad" aria-labelledby="checkout-payment">
            <h2 id="checkout-payment" className="card-title">{t('payment')}</h2>
            {/* The method is part of the frozen request: locked with the other inputs while sending or unknown (plan D3). */}
            <div className="grid-2" role="radiogroup" aria-labelledby="checkout-payment">
              <label className={`choice${method === 'COD' ? ' is-selected' : ''}`}>
                <input type="radio" name="checkout-payment" value="COD" checked={method === 'COD'} disabled={locked}
                  onChange={() => setMethod('COD')} />
                <span><strong>{t('cashOnDelivery')}</strong></span>
              </label>
              <label className={`choice${method === 'ONLINE' ? ' is-selected' : ''}`}>
                <input type="radio" name="checkout-payment" value="ONLINE" checked={method === 'ONLINE'} disabled={locked}
                  aria-labelledby="checkout-payment-online" aria-describedby="checkout-payment-online-methods"
                  onChange={() => setMethod('ONLINE')} />
                <span>
                  <strong id="checkout-payment-online">{t('payOnline')}</strong><br />
                  <span id="checkout-payment-online-methods" className="small muted">{t('payOnlineMethods')}</span>
                </span>
              </label>
            </div>
          </section>
        </form>
        <aside className="card sticky" aria-label={t('summary')}>
          <div className="card-body totals">
            <div><span>{t('itemsCount', { count: totals.count })}</span><strong>{taka(totals.items)}</strong></div>
            <div className="save"><span>{t('youSave')}</span><span>{taka(totals.saving)}</span></div>
            <div><span>{t('deliveryFee')}</span><span>{taka(totals.fee)}</span></div>
            <div className="grand"><span>{t('total')}</span><span>{taka(totals.total)}</span></div>
            <button type="submit" form="checkout-form" className="btn btn-primary btn-block mt-8" disabled={blocked}
              aria-busy={sending || undefined}>
              {t(sending ? 'placing' : 'placeOrder')}
            </button>
          </div>
        </aside>
      </div>
    </main>
  );
}

function EmptyCheckout() {
  const t = useTranslations('checkout');
  const tCart = useTranslations('cart');
  return (
    <main className="container page">
      <h1>{t('title')}</h1>
      <section className="center empty-state">
        <h2>{tCart('empty')}</h2>
        <Link className="btn btn-primary" href="/">{tCart('startShopping')}</Link>
      </section>
    </main>
  );
}
