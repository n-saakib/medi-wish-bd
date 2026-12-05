'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { ProductImage } from '../catalog/ProductImage';
import type { ApiClientOptions } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { nextDhakaMidnight, requestCartQuote, type CartQuote, type QuoteRequestLine } from '../lib/cartQuote';
import { imageAlt } from '../lib/productImages';
import { Alert } from '../shell/Alert';
import { Icon } from '../shell/Icon';
import { focusOtherStepperButton } from './AddToCartButton';
import {
  acknowledgePrices, maxLineQuantity, readCart, removeFromCart, setCartQuantity, useCart, type CartLine,
} from './cartStore';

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
 * Adds a notice for each AVAILABLE line whose quoted price differs from the price the shopper last saw, keeping the
 * first "was" price of an earlier notice; a notice back at its first price goes. Pure, so React may call it twice.
 */
function withNotices(notices: Record<string, Notice>, seen: CartLine[], quote: CartQuote): Record<string, Notice> {
  const next = { ...notices };
  for (const quoted of quote.lines) {
    const line = seen.find((item) => item.productId === quoted.productId);
    if (!line || !quoted.price || line.seenPrice === quoted.price.price) continue;
    const previous = notices[quoted.productId]?.previous ?? line.seenPrice;
    if (previous === quoted.price.price) delete next[quoted.productId];
    else next[quoted.productId] = { previous, price: quoted.price.price };
  }
  return next;
}

/**
 * The `/cart` page. Lines come from the guest cart; their prices only ever come from the API quote, requested 300 ms
 * after the lines or quantities last changed, when the tab becomes visible again and at the Asia/Dhaka midnight after
 * the quoted date. A newer request cancels an older one, and only the latest answer is shown. While a quote is pending,
 * changed lines hide their totals and the summary says it is updating; when it fails, the lines stay without prices and
 * **Try again** asks again.
 */
export function CartView({ api }: { api?: ApiClientOptions }) {
  const t = useTranslations('cart');
  const tStore = useTranslations('storefront');
  const tImages = useTranslations('productImages');
  const lines = useCart();
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [notices, setNotices] = useState<Record<string, Notice>>({});
  const focusEmpty = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const midnightRequote = useRef<{ pricedOn: string; retries: number } | null>(null);

  const hasLines = lines !== null && lines.length > 0;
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
        const seen = readCart();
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
  const taka = (amount: string) => formatTaka(amount, currency);

  if (lines === null) {
    return (
      <main className="container page">
        <h1>{t('title')}</h1>
        <p className="muted">{t('loading')}</p>
      </main>
    );
  }

  if (lines.length === 0) {
    return (
      <main className="container page">
        <h1>{t('title')}</h1>
        <section className="center empty-state">
          <h2 tabIndex={-1} ref={(element) => {
            if (element && focusEmpty.current) {
              focusEmpty.current = false;
              element.focus();
            }
          }}>{t('empty')}</h2>
          <Link className="btn btn-primary" href="/">{t('startShopping')}</Link>
        </section>
      </main>
    );
  }

  const settled = outcome !== null && outcome.generation === generation;
  const failed = settled && outcome.failed;
  // After a failure the kept quote only arms the midnight re-quote; its prices stay hidden until a new quote settles.
  const quote = outcome?.failed ? null : outcome?.quote ?? null;

  const remove = (index: number) => {
    const neighbour = lines[index + 1] ?? lines[index - 1];
    if (neighbour) listRef.current?.querySelector<HTMLButtonElement>(`[data-remove="${neighbour.productId}"]`)?.focus();
    else focusEmpty.current = true;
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
          <div key={line.productId} className="alert alert-warn">
            <Icon name="alert" />
            <p>
              {t('priceChanged', {
                name: line.name, price: taka(notices[line.productId].price), previous: taka(notices[line.productId].previous),
              })}
            </p>
          </div>
        ))}
      </div>
      <div className="split">
        <section className="card">
          <div className="card-body" ref={listRef}>
            {lines.map((line, index) => {
              const quoted = quote?.lines.find((item) => item.productId === line.productId);
              const available = quoted?.status === 'AVAILABLE' ? quoted : null;
              const unavailable = quoted?.status === 'UNAVAILABLE';
              const image = available?.product?.image ?? null;
              return (
                <div className="line-item" key={line.productId}>
                  {/* Decorative: the name beside it is the line's text, as on the Product cards. */}
                  <div aria-hidden="true">
                    <ProductImage image={image} alt={image ? imageAlt(image, line.name, 0, tImages) : line.name} sizes="72px"
                      className="line-thumb" />
                  </div>
                  <div className="line-meta">
                    {available
                      ? <Link className="strong line-name" href={`/products/${line.productId}`}>{line.name}</Link>
                      : <span className="strong line-name">{line.name}</span>}
                    <div className="meta">
                      {available?.price ? t('unitPrice', { saleUnit: line.saleUnit, price: taka(available.price.price) }) : line.saleUnit}
                    </div>
                    {unavailable && <p className="meta line-unavailable">{t('unavailable')}</p>}
                  </div>
                  <div className="right">
                    {available?.lineTotal && available.quantity === line.quantity && <strong>{taka(available.lineTotal)}</strong>}
                    <div className="row line-actions">
                      {!unavailable && (
                        <div className="stepper">
                          <button type="button" aria-label={t('decrease', { name: line.name })} disabled={line.quantity <= 1}
                            onClick={(event) => {
                              if (line.quantity - 1 <= 1) focusOtherStepperButton(event.currentTarget);
                              setCartQuantity(line.productId, line.quantity - 1);
                            }}>
                            <Icon name="minus" />
                          </button>
                          <span>{line.quantity}</span>
                          <button type="button" aria-label={t('increase', { name: line.name })}
                            disabled={line.quantity >= maxLineQuantity} onClick={(event) => {
                              if (line.quantity + 1 >= maxLineQuantity) focusOtherStepperButton(event.currentTarget);
                              setCartQuantity(line.productId, line.quantity + 1);
                            }}>
                            <Icon name="plus" />
                          </button>
                        </div>
                      )}
                      <button type="button" className="icon-btn" data-remove={line.productId}
                        aria-label={t('remove', { name: line.name })} onClick={() => remove(index)}>
                        <Icon name="trash" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
        {!failed && (
          <aside className="card sticky" aria-label={t('summary')}>
            <div className="card-body totals" aria-busy={settled ? undefined : true}>
              {settled && quote ? (
                <>
                  <div><span>{t('items')}</span><strong>{taka(quote.summary.items)}</strong></div>
                  <div className="save"><span>{t('youSave')}</span><span>{taka(quote.summary.saving)}</span></div>
                </>
              ) : <p className="muted mb-0">{t('loading')}</p>}
            </div>
          </aside>
        )}
      </div>
    </main>
  );
}
