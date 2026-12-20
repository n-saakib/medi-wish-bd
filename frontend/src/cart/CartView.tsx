'use client';

import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useOptionalSession } from '../auth/SessionProvider';
import { ProductImage } from '../catalog/ProductImage';
import { useDeliveryFee, type DeliveryFee } from '../checkout/useDeliveryFee';
import type { SeenPrice } from '../lib/accountCart';
import type { ApiClientOptions } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { nextDhakaMidnight, requestCartQuote, type CartQuote, type QuoteRequestLine } from '../lib/cartQuote';
import { checkoutTotal } from '../lib/checkout';
import { imageAlt } from '../lib/productImages';
import type { PublicImage } from '../lib/publicCards';
import { Alert } from '../shell/Alert';
import { Icon } from '../shell/Icon';
import {
  markAccountPricesSeen, reloadAccountCart, removeAccountLine, setAccountQuantity, useAccountCart, type AccountLine,
} from './accountCartStore';
import { focusOtherStepperButton } from './AddToCartButton';
import {
  acknowledgePrices, maxLineQuantity, readCart, removeFromCart, setCartQuantity, useCart, type CartLine,
} from './cartStore';
import { holdMergeNotice, releaseMergeNotice, useMergeNotice, type MergeItem } from './mergeNotice';

const quoteDelayMs = 300;
/** The Dhaka-midnight re-quote waits this long past midnight, so a device clock slightly ahead still gets the new date. */
const midnightMarginMs = 5_000;
/** When the midnight re-quote still returns the old `pricedOn`, it is retried this often, at most `midnightRetries` times. */
const midnightRetryMs = 60_000;
const midnightRetries = 10;
/** A next midnight further away than this means the device clock is far behind the API; no re-quote is armed. */
const midnightHorizonMs = 25 * 60 * 60 * 1000;

/** A price change shown for the rest of the visit: the first price the shopper saw and the latest quoted one. */
type Notice = { previous: string; price: string };
/**
 * The last settled quote request: `quote` is the latest good quote, kept on failure only to arm the midnight re-quote
 * (its prices are not shown again until a new quote settles).
 * `generation` names the request, so an answer for an earlier visit to the same lines and quantities (1→2→1) never
 * counts as the answer for the current one.
 */
type Outcome = { generation: number; quote: CartQuote | null; failed: boolean };

/**
 * Adds a notice for each AVAILABLE line whose current price differs from the price the shopper last saw, keeping the
 * first "was" price of an earlier notice; a notice back at its first price goes. Pure, so React may call it twice.
 */
function withNotices(notices: Record<string, Notice>, seen: { productId: string; price: string }[], quote: CartQuote) {
  const next = { ...notices };
  for (const quoted of quote.lines) {
    const line = seen.find((item) => item.productId === quoted.productId);
    if (!line || !quoted.price || line.price === quoted.price.price) continue;
    const previous = notices[quoted.productId]?.previous ?? line.price;
    if (previous === quoted.price.price) delete next[quoted.productId];
    else next[quoted.productId] = { previous, price: quoted.price.price };
  }
  return next;
}

/**
 * The `/cart` page: the account cart while signed in, otherwise the guest cart of this tab. Both show the same lines,
 * notices and summary; only where the lines and prices come from differs.
 */
export function CartView({ api }: { api?: ApiClientOptions }) {
  const session = useOptionalSession();
  const account = session !== null && session.profile !== null && !session.signingOut;
  // While the session restores, an empty tab cart may belong to a signed-in Customer: show loading, not "empty".
  const restoring = session !== null && session.restoring;
  return account
    ? <AccountCartView generation={session.generation} api={api} />
    : <GuestCartView api={api} restoring={restoring} />;
}

type StepperProps = {
  name: string;
  quantity: number;
  decreaseDisabled: boolean;
  onDecrease(button: HTMLButtonElement): void;
  onIncrease(button: HTMLButtonElement): void;
};

type LineProps = {
  productId: string;
  name: string;
  /** The Sale Unit line under the name; `null` shows none. */
  meta: string | null;
  image: PublicImage | null;
  linked: boolean;
  total: string | null;
  unavailable: boolean;
  stepper: StepperProps | null;
  /** A closing account: the controls stay focusable but do nothing (`aria-disabled`). */
  locked: boolean;
  onRemove(): void;
};

function CartLineItem({ productId, name, meta, image, linked, total, unavailable, stepper, locked, onRemove }: LineProps) {
  const t = useTranslations('cart');
  const tImages = useTranslations('productImages');
  const format = useFormatter();
  const lock = locked ? { 'aria-disabled': true as const } : {};
  return (
    <div className="line-item">
      {/* Decorative: the name beside it is the line's text, as on the Product cards. */}
      <div aria-hidden="true">
        <ProductImage image={image} alt={image ? imageAlt(image, name, 0, tImages) : name} sizes="72px" className="line-thumb" />
      </div>
      <div className="line-meta">
        {linked
          ? <Link className="strong line-name" href={`/products/${productId}`}>{name}</Link>
          : <span className="strong line-name">{name}</span>}
        {meta && <div className="meta">{meta}</div>}
        {unavailable && <p className="meta line-unavailable">{t('unavailable')}</p>}
      </div>
      <div className="right">
        {total && <strong>{total}</strong>}
        <div className="row line-actions">
          {stepper && (
            <div className="stepper">
              <button type="button" aria-label={t('decrease', { name })} disabled={stepper.decreaseDisabled} {...lock}
                onClick={(event) => { if (!locked) stepper.onDecrease(event.currentTarget); }}>
                <Icon name="minus" />
              </button>
              <span>{format.number(stepper.quantity, { useGrouping: false })}</span>
              <button type="button" aria-label={t('increase', { name })} disabled={stepper.quantity >= maxLineQuantity} {...lock}
                onClick={(event) => { if (!locked) stepper.onIncrease(event.currentTarget); }}>
                <Icon name="plus" />
              </button>
            </div>
          )}
          <button type="button" className="icon-btn" data-remove={productId} aria-label={t('remove', { name })} {...lock}
            onClick={() => { if (!locked) onRemove(); }}>
            <Icon name="trash" />
          </button>
        </div>
      </div>
    </div>
  );
}

type SummaryProps = {
  totals: { items: string; saving: string } | null;
  fee: DeliveryFee;
  /** The cart may go to checkout: an available line, nothing pending, not closing. The fee must be loaded too. */
  checkout: boolean;
  children?: ReactNode;
};

/**
 * Items, You save, Delivery and Total, then **Checkout** (Ticket 25 §7.1). Delivery, Total and **Checkout** show only
 * with the items total; while the fee loads or after it failed, Delivery says so and Total and **Checkout** are absent.
 */
function CartSummary({ totals, fee, checkout, children }: SummaryProps) {
  const t = useTranslations('cart');
  const locale = useLocale() as Locale;
  const tStore = useTranslations('storefront');
  const currency = tStore('currency');
  const deliveryFee = fee.failed ? null : fee.fee;
  return (
    <aside className="card sticky" aria-label={t('summary')}>
      <div className="card-body totals" aria-busy={totals ? undefined : true}>
        {totals ? (
          <>
            <div><span>{t('items')}</span><strong>{formatTaka(totals.items, currency, locale)}</strong></div>
            <div className="save"><span>{t('youSave')}</span><span>{formatTaka(totals.saving, currency, locale)}</span></div>
            <div>
              <span>{t('delivery')}</span>
              {deliveryFee !== null
                ? <span>{formatTaka(deliveryFee, currency, locale)}</span>
                : <span className="muted small">{t(fee.failed ? 'deliveryFailed' : 'loading')}</span>}
            </div>
            {deliveryFee !== null && (
              <div className="grand"><span>{t('total')}</span><span>{formatTaka(checkoutTotal(totals.items, deliveryFee), currency, locale)}</span></div>
            )}
            {deliveryFee !== null && checkout && (
              <Link className="btn btn-primary btn-block mt-8" href="/checkout">{t('checkout')}</Link>
            )}
          </>
        ) : <p className="muted mb-0">{t('loading')}</p>}
        {children}
      </div>
    </aside>
  );
}

function LoadingCart() {
  const t = useTranslations('cart');
  return (
    <main className="container page">
      <h1>{t('title')}</h1>
      <p className="muted">{t('loading')}</p>
    </main>
  );
}

function EmptyCart({ focusRef, children }: { focusRef: RefObject<boolean>; children?: ReactNode }) {
  const t = useTranslations('cart');
  return (
    <main className="container page">
      <h1>{t('title')}</h1>
      {children}
      <section className="center empty-state">
        <h2 tabIndex={-1} ref={(element) => {
          if (element && focusRef.current) {
            focusRef.current = false;
            element.focus();
          }
        }}>{t('empty')}</h2>
        <Link className="btn btn-primary" href="/">{t('startShopping')}</Link>
      </section>
    </main>
  );
}

function WarnNotice({ children }: { children: ReactNode }) {
  return (
    <div className="alert alert-warn">
      <Icon name="alert" />
      <p>{children}</p>
    </div>
  );
}

/** Moves the focus off a line that is about to go: to the next line's Remove, else the previous one, else the empty heading. */
function focusAfterRemove(list: HTMLElement | null, lines: { productId: string }[], index: number, focusEmpty: RefObject<boolean>) {
  const neighbour = lines[index + 1] ?? lines[index - 1];
  if (neighbour) list?.querySelector<HTMLButtonElement>(`[data-remove="${neighbour.productId}"]`)?.focus();
  else focusEmpty.current = true;
}

/**
 * The guest cart of this tab. Its prices only ever come from the API quote, requested 300 ms after the lines or
 * quantities last changed, when the tab becomes visible again and at the Asia/Dhaka midnight after the quoted date. A
 * newer request cancels an older one, and only the latest answer is shown. While a quote is pending, changed lines hide
 * their totals and the summary says it is updating; when it fails, the lines stay without prices and **Try again** asks
 * again. Under the summary, **Sign in** offers to keep the cart with an account.
 */
function GuestCartView({ api, restoring = false }: { api?: ApiClientOptions; restoring?: boolean }) {
  const t = useTranslations('cart');
  const locale = useLocale() as Locale;
  const tStore = useTranslations('storefront');
  const lines = useCart();
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [notices, setNotices] = useState<Record<string, Notice>>({});
  const focusEmpty = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const midnightRequote = useRef<{ pricedOn: string; retries: number } | null>(null);

  const hasLines = lines !== null && lines.length > 0;
  const fee = useDeliveryFee(api, hasLines);
  const requestKey = hasLines ? JSON.stringify(lines.map(({ productId, quantity }) => ({ productId, quantity }))) : '';
  const key = requestKey === '' ? '' : `${attempt}:${requestKey}`;
  // Each change of key starts a new generation, even when the key returns to an earlier value.
  const [request, setRequest] = useState({ key, generation: 0 });
  let generation = request.generation;
  if (request.key !== key) {
    generation += 1;
    setRequest({ key, generation });
  }
  const baseUrl = api?.baseUrl;
  const fetcher = api?.fetch;

  useEffect(() => {
    if (key === '') return undefined;
    const requested = JSON.parse(requestKey) as QuoteRequestLine[];
    let current = true;
    let controller: AbortController | undefined;
    const timer = setTimeout(() => {
      controller = new AbortController();
      requestCartQuote(requested, controller.signal, { baseUrl, fetch: fetcher }).then((quote) => {
        if (!current) return;
        const seen = readCart().map((line) => ({ productId: line.productId, price: line.seenPrice }));
        setNotices((previous) => withNotices(previous, seen, quote));
        acknowledgePrices(quote);
        setOutcome({ generation, quote, failed: false });
      }, () => {
        if (current) setOutcome((previous) => ({ generation, quote: previous?.quote ?? null, failed: true }));
      });
    }, quoteDelayMs);
    return () => {
      current = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [key, generation, requestKey, baseUrl, fetcher]);

  useEffect(() => {
    if (!hasLines) return undefined;
    const requote = () => {
      if (document.visibilityState === 'visible') setAttempt((value) => value + 1);
    };
    document.addEventListener('visibilitychange', requote);
    return () => document.removeEventListener('visibilitychange', requote);
  }, [hasLines]);

  // Re-armed after every settled quote: the next Dhaka midnight after `pricedOn` (plus a margin), or, when that
  // re-quote came back with the same `pricedOn` (the device clock is ahead of the API), a bounded retry. A `pricedOn`
  // already in the past with no midnight re-quote behind it arms nothing, and neither does one more than 25 hours away
  // (a device clock that far behind would otherwise re-quote in a loop once the delay passes the timer limit).
  const pricedOn = outcome?.quote?.pricedOn;
  useEffect(() => {
    if (!hasLines || !pricedOn) return undefined;
    const delay = nextDhakaMidnight(pricedOn) + midnightMarginMs - Date.now();
    const fired = midnightRequote.current;
    const retries = fired?.pricedOn === pricedOn ? fired.retries : null;
    if (delay > midnightHorizonMs || (delay <= 0 && (retries === null || retries >= midnightRetries))) return undefined;
    const timer = setTimeout(() => {
      midnightRequote.current = { pricedOn, retries: delay > 0 ? 0 : (retries ?? 0) + 1 };
      setAttempt((value) => value + 1);
    }, delay > 0 ? delay : midnightRetryMs);
    return () => clearTimeout(timer);
  }, [hasLines, pricedOn, outcome]);

  const currency = tStore('currency');
  const taka = (amount: string) => formatTaka(amount, currency, locale);

  if (lines === null || (restoring && lines.length === 0)) return <LoadingCart />;
  if (lines.length === 0) return <EmptyCart focusRef={focusEmpty} />;

  const settled = outcome !== null && outcome.generation === generation;
  const failed = settled && outcome.failed;
  // After a failure the kept quote only arms the midnight re-quote; its prices stay hidden until a new quote settles.
  const quote = outcome?.failed ? null : outcome?.quote ?? null;

  const remove = (index: number) => {
    focusAfterRemove(listRef.current, lines, index, focusEmpty);
    removeFromCart(lines[index].productId);
  };

  const retry = () => {
    // Try again goes away while the new quote is pending; the page heading keeps the focus.
    headingRef.current?.focus();
    setAttempt((value) => value + 1);
  };

  // A notice carries prices, so it shows only beside a quoted AVAILABLE line; it returns when a good quote settles.
  const shownNotices = quote === null ? [] : lines.filter((line) => notices[line.productId]
    && quote.lines.some((item) => item.productId === line.productId && item.status === 'AVAILABLE'));

  return (
    <main className="container page">
      <h1 tabIndex={-1} ref={headingRef}>{t('title')}</h1>
      {failed && (
        <div className="cart-error">
          <Alert tone="danger">{t('quoteFailed')}</Alert>
          <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
        </div>
      )}
      {/* Always present, so a notice added to it is announced once; the notices inside have no role of their own. */}
      <div className="cart-notices" aria-live="polite">
        {shownNotices.map((line) => (
          <WarnNotice key={line.productId}>
            {t('priceChanged', {
              name: line.name, price: taka(notices[line.productId].price), previous: taka(notices[line.productId].previous),
            })}
          </WarnNotice>
        ))}
      </div>
      <div className="split">
        <section className="card">
          <div className="card-body" ref={listRef}>
            {lines.map((line: CartLine, index) => {
              const quoted = quote?.lines.find((item) => item.productId === line.productId);
              const available = quoted?.status === 'AVAILABLE' ? quoted : null;
              const unavailable = quoted?.status === 'UNAVAILABLE';
              return (
                <CartLineItem key={line.productId} productId={line.productId} name={line.name}
                  meta={available?.price ? t('unitPrice', { saleUnit: line.saleUnit, price: taka(available.price.price) }) : line.saleUnit}
                  image={available?.product?.image ?? null} linked={available !== null}
                  total={available?.lineTotal && available.quantity === line.quantity ? taka(available.lineTotal) : null}
                  unavailable={unavailable} locked={false} onRemove={() => remove(index)}
                  stepper={unavailable ? null : {
                    name: line.name, quantity: line.quantity, decreaseDisabled: line.quantity <= 1,
                    onDecrease: (button) => {
                      if (line.quantity - 1 <= 1) focusOtherStepperButton(button);
                      setCartQuantity(line.productId, line.quantity - 1);
                    },
                    onIncrease: (button) => {
                      if (line.quantity + 1 >= maxLineQuantity) focusOtherStepperButton(button);
                      setCartQuantity(line.productId, line.quantity + 1);
                    },
                  }} />
              );
            })}
          </div>
        </section>
        {!failed && (
          <CartSummary totals={settled && quote ? quote.summary : null} fee={fee}
            checkout={settled && quote !== null && quote.summary.availableLines > 0}>
            <p className="cart-prompt small muted center mb-0">
              {t.rich('signInToSave', { link: (chunks) => <Link href="/sign-in">{chunks}</Link> })}
            </p>
          </CartSummary>
        )}
      </div>
    </main>
  );
}

/** The text of one merge-outcome item (E12). */
function mergeText(item: MergeItem, t: ReturnType<typeof useTranslations<'cart'>>, taka: (amount: string) => string): string {
  switch (item.kind) {
    case 'capped': return t('mergeCapped', { saleUnit: item.saleUnit, name: item.name });
    case 'full': return t('mergeFull', { name: item.name });
    case 'unavailable': return t('mergeUnavailable', { name: item.name });
    default: return t('priceChanged', { name: item.name, price: taka(item.price), previous: taka(item.previous) });
  }
}

/** The ids and prices of AVAILABLE lines whose price was never marked seen, or was seen at another price. */
function unseenKey(cart: CartQuote | null, seen: SeenPrice[]): string {
  if (!cart) return '';
  const unseen = cart.lines.filter((line) => line.price
    && seen.find((item) => item.productId === line.productId)?.price !== line.price.price);
  return unseen.map((line) => `${line.productId}:${line.price!.price}`).join(',');
}

/**
 * The signed-in Customer's account cart. Lines, prices and totals come from the store's server copy (no quote is
 * requested); an edit shows at once, its line total and the summary wait for the answer. Price changes since the
 * Customer last saw a price, the outcome of a merge, a failed merge or update, and a closing account are announced in
 * the one notice region. A line no longer sold keeps the name this page last saw (else a neutral name) and offers only
 * Remove. The cart is read again at the Asia/Dhaka midnight after its priced date.
 */
function AccountCartView({ generation, api }: { generation: number; api?: ApiClientOptions }) {
  const t = useTranslations('cart');
  const locale = useLocale() as Locale;
  const tStore = useTranslations('storefront');
  const store = useAccountCart();
  const fee = useDeliveryFee(api, store.generation === generation && (store.lines?.length ?? 0) > 0);
  const merge = useMergeNotice();
  const [notices, setNotices] = useState<Record<string, Notice>>({});
  const [noticedCart, setNoticedCart] = useState<CartQuote | null>(null);
  const focusEmpty = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const current = store.generation === generation;
  const ready = current && store.status === 'ready' && store.lines !== null;
  const cart = ready ? store.cart : null;
  // A price change is kept for the visit (D5): each new server copy adds to the notices, computed during render.
  if (cart !== null && cart !== noticedCart) {
    setNoticedCart(cart);
    setNotices(withNotices(notices, store.seenPrices, cart));
  }

  const unseen = unseenKey(cart, store.seenPrices);
  useEffect(() => {
    if (unseen !== '') markAccountPricesSeen(unseen);
  }, [unseen]);

  // Shown here, the merge notice is no longer stored; it goes from memory once the Customer leaves /cart.
  const showsMerge = ready && merge !== null;
  useEffect(() => {
    if (!showsMerge) return undefined;
    holdMergeNotice();
    return releaseMergeNotice;
  }, [showsMerge, merge]);

  const pricedOn = cart?.pricedOn;
  useEffect(() => {
    if (!pricedOn) return undefined;
    const delay = nextDhakaMidnight(pricedOn) + midnightMarginMs - Date.now();
    if (delay <= 0 || delay > midnightHorizonMs) return undefined;
    const timer = setTimeout(reloadAccountCart, delay);
    return () => clearTimeout(timer);
  }, [pricedOn]);

  const currency = tStore('currency');
  const taka = (amount: string) => formatTaka(amount, currency, locale);

  const retry = () => {
    headingRef.current?.focus();
    reloadAccountCart();
  };

  if (current && store.status === 'failed') {
    return (
      <main className="container page">
        <h1 tabIndex={-1} ref={headingRef}>{t('title')}</h1>
        <div className="cart-error">
          <Alert tone="danger">{t('loadFailed')}</Alert>
          <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
        </div>
      </main>
    );
  }
  if (!ready || !cart || !store.lines) return <LoadingCart />;

  const lines = store.lines;
  const locked = store.closing;
  const nameOf = (line: AccountLine) => line.product?.name ?? store.names[line.productId]?.name ?? t('unknownProduct');
  const remove = (index: number) => {
    focusAfterRemove(listRef.current, lines, index, focusEmpty);
    removeAccountLine(lines[index].productId);
  };

  // The same price change can come from the merge and from the seen prices; it is said once.
  const priceTexts = lines.filter((line) => notices[line.productId] && line.status === 'AVAILABLE').map((line) =>
    t('priceChanged', { name: nameOf(line), price: taka(notices[line.productId].price), previous: taka(notices[line.productId].previous) }));
  const mergeTexts = (merge ?? []).map((item) => mergeText(item, t, taka)).filter((text) => !priceTexts.includes(text));
  const texts = [...new Set([...mergeTexts, ...priceTexts])];

  const top = (
    <>
      {store.mergeFailed && (
        <div className="cart-error">
          <Alert tone="danger">{t('mergeFailed')}</Alert>
          <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>
        </div>
      )}
      {/* Always present, so a notice added to it is announced once; the notices inside have no role of their own. */}
      <div className="cart-notices" aria-live="polite">
        {store.closing && <WarnNotice>{t('closing')}</WarnNotice>}
        {store.updateFailed && (
          <div className="alert alert-danger">
            <Icon name="alert" />
            <p>{t('updateFailed')}</p>
          </div>
        )}
        {texts.map((text) => <WarnNotice key={text}>{text}</WarnNotice>)}
      </div>
    </>
  );

  if (lines.length === 0) return <EmptyCart focusRef={focusEmpty}>{top}</EmptyCart>;

  return (
    <main className="container page">
      <h1 tabIndex={-1} ref={headingRef}>{t('title')}</h1>
      {top}
      <div className="split">
        <section className="card">
          <div className="card-body" ref={listRef}>
            {lines.map((line, index) => {
              const name = nameOf(line);
              const available = line.status === 'AVAILABLE' && line.product && line.price ? line : null;
              const saleUnit = line.product?.saleUnit ?? store.names[line.productId]?.saleUnit ?? null;
              return (
                <CartLineItem key={line.productId} productId={line.productId} name={name}
                  meta={available ? t('unitPrice', { saleUnit: available.product!.saleUnit, price: taka(available.price!.price) }) : saleUnit}
                  image={available?.product?.image ?? null} linked={available !== null}
                  total={available?.lineTotal && !line.changed ? taka(available.lineTotal) : null}
                  unavailable={!available} locked={locked} onRemove={() => remove(index)}
                  stepper={available ? {
                    name, quantity: line.quantity, decreaseDisabled: false,
                    // − at 1 removes the line, as on a card.
                    onDecrease: () => {
                      if (line.quantity <= 1) remove(index);
                      else setAccountQuantity(line.productId, line.quantity - 1);
                    },
                    onIncrease: (button) => {
                      if (line.quantity + 1 >= maxLineQuantity) focusOtherStepperButton(button);
                      setAccountQuantity(line.productId, line.quantity + 1);
                    },
                  } : null} />
              );
            })}
          </div>
        </section>
        <CartSummary totals={store.pending ? null : cart.summary} fee={fee}
          checkout={!store.pending && !store.closing && cart.summary.availableLines > 0} />
      </div>
    </main>
  );
}
