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
import type { CheckoutAddress, PlacementResult } from '../lib/checkout';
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
  /** Where the guest payment start is sent (tests); the account start goes through the session. */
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
        {total && <p className="muted">{t(online ? 'payOnlineNote' : 'payOnDelivery', { total: formatTaka(total, tStore('currency')) })}</p>}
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
