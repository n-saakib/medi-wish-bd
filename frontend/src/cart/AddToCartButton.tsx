'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Icon } from '../shell/Icon';
import { failureSerial, readAccountCart } from './accountCartStore';
import { maxLineQuantity, readCart } from './cartStore';
import { useActiveCart } from './useCart';

type Props = { productId: string; name: string; saleUnit: string; price: string };
type FocusTarget = 'add' | 'increase';
type Note = 'full' | 'closing' | 'updateFailed';

/**
 * Called by a stepper button that is about to disable itself (+ reaching 99, − reaching 1): when it has the keyboard
 * focus, the focus moves to the stepper's other button instead of falling to the page.
 */
export function focusOtherStepperButton(button: HTMLButtonElement): void {
  if (document.activeElement !== button) return;
  Array.from(button.parentElement?.querySelectorAll('button') ?? []).find((other) => other !== button)?.focus();
}

/**
 * A product card's cart control: **Add** puts one Sale Unit in the cart at the shown price, then the card shows a
 * stepper (− count +) for that line. − at 1 removes the line and brings **Add** back. A full cart keeps **Add** and says
 * why, in visible text and in the card's polite live region. A Product already in the cart shows its stepper once the
 * cart is known after hydration. Signed in, the cart is the account cart: **Add** waits (disabled, `aria-busy`) until it
 * has loaded, and an edit the API refuses or fails returns the card to what the server holds, with the reason below.
 */
export function AddToCartButton({ productId, name, saleUnit, price }: Props) {
  const t = useTranslations('cart');
  const format = useFormatter();
  const cart = useActiveCart();
  const id = productId.toLowerCase();
  const line = cart.lines?.find((item) => item.productId === id) ?? null;
  const [message, setMessage] = useState<'added' | 'full' | 'closing' | null>(null);
  // Counts adds, so "cart is full" after a second press is a new node and is announced again.
  const [presses, setPresses] = useState(0);
  // Failures recorded before this card's last press belong to another control or visit.
  const [pressedAt, setPressedAt] = useState(failureSerial);
  const focusNext = useRef<FocusTarget | null>(null);

  const focusWhenShown = (target: FocusTarget) => (element: HTMLButtonElement | null) => {
    if (element && focusNext.current === target) {
      focusNext.current = null;
      element.focus();
    }
  };

  const press = () => {
    setPressedAt(failureSerial());
    setPresses((value) => value + 1);
  };

  const add = () => {
    // A second click before the stepper renders finds the line already added and only moves focus.
    const held = cart.account ? readAccountCart().lines : readCart();
    if (held?.some((item) => item.productId === id)) {
      focusNext.current = 'increase';
      return;
    }
    press();
    const outcome = cart.add(productId, 1, { name, saleUnit, price });
    if (outcome === 'full' || outcome === 'closing') {
      setMessage(outcome);
      return;
    }
    if (outcome === 'invalid') return;
    focusNext.current = 'increase';
    setMessage('added');
  };

  const decrease = () => {
    if (!line) return;
    press();
    if (line.quantity > 1) {
      cart.setQuantity(productId, line.quantity - 1);
      return;
    }
    focusNext.current = 'add';
    setMessage(null);
    cart.remove(productId);
  };

  const failure = cart.failure && cart.failure.productId === id && cart.failure.serial > pressedAt ? cart.failure.reason : null;
  const note: Note | null = failure ?? (message === 'full' || message === 'closing' ? message : null);
  const live = note ?? message;

  return (
    <div className="card-cart">
      {line ? (
        <div className="stepper">
          <button type="button" aria-label={t('decrease', { name })} onClick={decrease}>
            <Icon name="minus" />
          </button>
          <span>{format.number(line.quantity, { useGrouping: false })}</span>
          <button type="button" ref={focusWhenShown('increase')} aria-label={t('increase', { name })}
            disabled={line.quantity >= maxLineQuantity} onClick={(event) => {
              if (line.quantity + 1 >= maxLineQuantity) focusOtherStepperButton(event.currentTarget);
              press();
              cart.setQuantity(productId, line.quantity + 1);
            }}>
            <Icon name="plus" />
          </button>
        </div>
      ) : (
        // Signed in, Add waits for the account cart: busy while it loads, and disabled while it could not be read.
        <button type="button" ref={focusWhenShown('add')} className="btn btn-secondary btn-sm btn-block"
          aria-label={t('addLabel', { name })} disabled={cart.loading || cart.failed} aria-busy={cart.loading || undefined}
          onClick={add}>
          <Icon name="plus" />{t('add')}
        </button>
      )}
      {note && <p className="cart-note">{t(note)}</p>}
      <span className="sr-only" aria-live="polite"><span key={presses}>{live ? t(live) : ''}</span></span>
    </div>
  );
}
