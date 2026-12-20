'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import { digitHandlers, latinDigits } from '../lib/digits';
import { Icon } from '../shell/Icon';
import { failureSerial } from './accountCartStore';
import { focusOtherStepperButton } from './AddToCartButton';
import { maxLineQuantity } from './cartStore';
import { useActiveCart, type ActiveAddOutcome } from './useCart';

type Props = { productId: string; name: string; saleUnit: string; price: string };
type Message = 'invalid' | 'updateFailed' | Exclude<ActiveAddOutcome, 'invalid'>;

/** A whole number 1–99 typed in the field, else `null`. */
function quantityOf(text: string): number | null {
  if (!/^\d{1,2}$/.test(text.trim())) return null;
  const quantity = Number(text.trim());
  return quantity >= 1 && quantity <= maxLineQuantity ? quantity : null;
}

/** The whole number typed in the field for the stepper to move from: 0 when there is none (blank or not digits). */
function stepperValueOf(text: string): number {
  return /^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : 0;
}

/**
 * The Product page's cart form: a labelled quantity field (1–99) between − and +, and **Add to cart**, its submit button,
 * so Enter in the field adds too. That adds the quantity in Sale Units at the shown price. The result (added, capped at
 * 99, cart full, a closing account or a quantity outside 1–99) is shown in a polite live region, which also describes
 * the field while it reports an invalid quantity, and **View cart** appears once the Product is in the cart. − and +
 * move the typed number (blank or not a number counts as 0) by one and keep the result within 1–99. Signed in, **Add to
 * cart** waits (disabled, `aria-busy`) until the account cart has loaded, and an add the API then refuses or fails
 * replaces the message with the reason.
 */
export function AddToCartForm({ productId, name, saleUnit, price }: Props) {
  const t = useTranslations('cart');
  const cart = useActiveCart();
  const id = useId();
  const messageId = useId();
  const [text, setText] = useState('1');
  const [message, setMessage] = useState<Message | null>(null);
  // Counts submissions, so the same message after a second Add to cart is a new node and is announced again.
  const [submissions, setSubmissions] = useState(0);
  // Failures recorded before the last submission belong to another control or visit.
  const [submittedAt, setSubmittedAt] = useState(failureSerial);
  const quantity = quantityOf(latinDigits(text));
  const stepperValue = stepperValueOf(latinDigits(text));

  const step = (change: number, button: HTMLButtonElement) => {
    const next = Math.min(maxLineQuantity, Math.max(1, stepperValue + change));
    if (change > 0 ? next >= maxLineQuantity : next <= 1) focusOtherStepperButton(button);
    setText(String(next));
    if (message === 'invalid') setMessage(null);
  };

  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (cart.loading || cart.failed) return;
    setSubmissions((value) => value + 1);
    setSubmittedAt(failureSerial());
    if (quantity === null) {
      setMessage('invalid');
      return;
    }
    const outcome = cart.add(productId, quantity, { name, saleUnit, price });
    setMessage(outcome === 'invalid' ? 'invalid' : outcome);
  };

  const failure = cart.failure && cart.failure.productId === productId.toLowerCase() && cart.failure.serial > submittedAt
    ? cart.failure.reason : null;
  const shown: Message | null = failure ?? message;
  const invalid = shown === 'invalid';
  return (
    <form className="cart-form" onSubmit={add}>
      <div className="row">
        <label htmlFor={id} className="sr-only">{t('quantity')}</label>
        <div className="stepper stepper-lg">
          <button type="button" aria-label={t('decrease', { name })} disabled={stepperValue <= 1}
            onClick={(event) => step(-1, event.currentTarget)}>
            <Icon name="minus" />
          </button>
          <input id={id} type="text" inputMode="numeric" autoComplete="off" maxLength={3} value={text}
            aria-invalid={invalid || undefined} aria-describedby={invalid ? messageId : undefined}
            {...digitHandlers(setText)} />
          <button type="button" aria-label={t('increase', { name })} disabled={stepperValue >= maxLineQuantity}
            onClick={(event) => step(1, event.currentTarget)}>
            <Icon name="plus" />
          </button>
        </div>
        <button type="submit" className="btn btn-primary add-to-cart" disabled={cart.loading || cart.failed}
          aria-busy={cart.loading || undefined}>{t('addToCart')}</button>
      </div>
      <p id={messageId} className="cart-message" aria-live="polite">
        <span key={submissions}>
          {shown === 'capped' ? t('capped', { saleUnit }) : shown === 'invalid' ? t('quantityInvalid') : shown ? t(shown) : ''}
        </span>
      </p>
      {(shown === 'added' || shown === 'capped' || shown === 'full') && (
        <Link className="btn btn-secondary" href="/cart">{t('viewCart')}</Link>
      )}
    </form>
  );
}
