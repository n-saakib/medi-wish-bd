'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Icon } from '../shell/Icon';
import { addToCart, maxLineQuantity, readCart, removeFromCart, setCartQuantity, useCartLine } from './cartStore';

type Props = { productId: string; name: string; saleUnit: string; price: string };
type FocusTarget = 'add' | 'increase';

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
 * stored cart is read after hydration.
 */
export function AddToCartButton({ productId, name, saleUnit, price }: Props) {
  const t = useTranslations('cart');
  const line = useCartLine(productId);
  const [message, setMessage] = useState<'added' | 'full' | null>(null);
  // Counts adds, so "cart is full" after a second press is a new node and is announced again.
  const [presses, setPresses] = useState(0);
  const focusNext = useRef<FocusTarget | null>(null);

  const focusWhenShown = (target: FocusTarget) => (element: HTMLButtonElement | null) => {
    if (element && focusNext.current === target) {
      focusNext.current = null;
      element.focus();
    }
  };

  const add = () => {
    // A second click before the stepper renders finds the line already added and only moves focus.
    if (readCart().some((item) => item.productId === productId.toLowerCase())) {
      focusNext.current = 'increase';
      return;
    }
    const outcome = addToCart(productId, 1, { name, saleUnit, price });
    if (outcome === 'full') {
      setMessage('full');
      setPresses((value) => value + 1);
      return;
    }
    if (outcome === 'invalid') return;
    focusNext.current = 'increase';
    setMessage('added');
  };

  const decrease = () => {
    if (!line) return;
    if (line.quantity > 1) {
      setCartQuantity(productId, line.quantity - 1);
      return;
    }
    focusNext.current = 'add';
    setMessage(null);
    removeFromCart(productId);
  };

  return (
    <div className="card-cart">
      {line ? (
        <div className="stepper">
          <button type="button" aria-label={t('decrease', { name })} onClick={decrease}>
            <Icon name="minus" />
          </button>
          <span>{line.quantity}</span>
          <button type="button" ref={focusWhenShown('increase')} aria-label={t('increase', { name })}
            disabled={line.quantity >= maxLineQuantity} onClick={(event) => {
              if (line.quantity + 1 >= maxLineQuantity) focusOtherStepperButton(event.currentTarget);
              setCartQuantity(productId, line.quantity + 1);
            }}>
            <Icon name="plus" />
          </button>
        </div>
      ) : (
        <>
          <button type="button" ref={focusWhenShown('add')} className="btn btn-secondary btn-sm btn-block"
            aria-label={t('addLabel', { name })} onClick={add}>
            <Icon name="plus" />{t('add')}
          </button>
          {message === 'full' && <p className="cart-note">{t('full')}</p>}
        </>
      )}
      <span className="sr-only" aria-live="polite"><span key={presses}>{message ? t(message) : ''}</span></span>
    </div>
  );
}
