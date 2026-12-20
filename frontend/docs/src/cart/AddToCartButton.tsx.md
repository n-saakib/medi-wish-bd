# `src/cart/AddToCartButton.tsx`

Source: [`src/cart/AddToCartButton.tsx`](../../../src/cart/AddToCartButton.tsx)

## Purpose and behavior

The cart control at the foot of every [`ProductCard`](../storefront/ProductCard.tsx.md) (home offers, category listing and search results; Ticket 23, E9). A client island with serializable props only (`productId`, `name`, `saleUnit`, `price` = the card's shown, possibly discounted price).

- **Add** (visible text "Add", accessible name "Add {name} to cart") adds one Sale Unit at the shown price, then the card shows a stepper: − (Decrease), the count (a plain span, not a button) and + (Increase, disabled at 99). Focus moves to Increase. When the focused + reaches 99, focus moves to −.
- If the store refuses the shown values (`invalid`), nothing is added, announced or focused.
- − at 1 removes the line, brings **Add** back and focuses it.
- A full cart (50 Products) keeps **Add** and shows the `full` text under it, also announced in the live region.
- The click handler reads the store first: a second click before the stepper renders only moves focus, so a double click adds one.
- A Product already in the cart shows **Add** in the server HTML and its stepper after hydration; another surface's change updates it.
- The live region is an `sr-only` span with `aria-live="polite"` and no `role="status"`. Its text sits in an inner span keyed by a press counter, so pressing **Add** again on a full cart announces the message again.

Also exports `focusOtherStepperButton(button)`, used by every stepper (`AddToCartForm`, `CartView`): when `button` has the focus, it focuses the other button of the same stepper, so a button about to become `disabled` does not drop keyboard focus to the page.

**Ticket 24.** The control uses [`useActiveCart`](useCart.ts.md), so signed in it edits the account cart. **Add** is disabled and `aria-busy` while the account cart loads and disabled after a failed read. A refused or failed edit for this Product after the last press (`full`, `closing`, `updateFailed`) shows its reason in `.cart-note` and in the live region, and the card returns to what the server holds; a closing account makes **Add** answer `closing` without a request.

**Ticket 65.** Numbers shown here go through `useFormatter().number(…, { useGrouping: false })`, so Bangla shows Bengali digits; English output is unchanged.

## Verification

[`AddToCartButton.test.tsx`](../../tests/AddToCartButton.test.tsx.md) (U-F24–U-F29, U-F49, the refused-values case); browser specs `cartPages`, `cartA11y`.
