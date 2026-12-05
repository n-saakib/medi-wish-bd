# `src/cart/CartView.tsx`

Source: [`src/cart/CartView.tsx`](../../../src/cart/CartView.tsx)

## Purpose and behavior

The `/cart` page body (Ticket 23, E8, E12, E13, D5–D7), following `agent-docs/ui-design/cart.html`: an h1 "Cart", the lines in a card and a summary aside beside them (below them at 960 px and narrower).

- **Before the cart is read** (server HTML and hydration): the h1 and "Updating prices…" only, never the empty state.
- **Empty:** "Your cart is empty" (an h2 with `tabIndex={-1}`) and **Start shopping** to `/`. No quote is sent.
- **Lines** (`.line-item`): a decorative image (inside an `aria-hidden` wrapper, as the Product cards hide theirs, so the name is not read twice), name, "Sale Unit · unit price", line total, stepper (− disabled at 1, + at 99) and a trash icon button "Remove {name}". The name links to `/products/{id}` only when the quote says AVAILABLE. An UNAVAILABLE line keeps its stored name and Sale Unit, says it is no longer available and offers only Remove.
- **Quote:** [`requestCartQuote`](../lib/cartQuote.ts.md) 300 ms after the ids or quantities last changed (the `useProductSearch` pattern: a newer request aborts the older one and only the latest answer is used), when the tab becomes visible again and 5 s after the Asia/Dhaka midnight after `pricedOn`. Every amount shown is the quote's; there is no client arithmetic.
- **Request generation:** each change of the request key (ids, quantities, retry counter) starts a new generation, derived during render; an outcome counts only for its own generation, so returning to earlier quantities (1→2→1) waits for a new answer instead of reusing an older success or failure.
- **Midnight re-quote:** re-armed after every settled quote. If the midnight re-quote comes back with the same `pricedOn` (device clock ahead of the API), it retries every 60 s, at most 10 times; a `pricedOn` already in the past without a midnight re-quote behind it arms nothing, nor does a next midnight more than 25 hours away (a device clock far behind the API; a delay past the browser's 32-bit timer limit would otherwise fire at once and re-quote in a loop), and nothing runs once the cart is empty.
- **Pending:** unit prices from the last quote stay, totals of changed lines are hidden, and the summary shows "Updating prices…" with `aria-busy="true"`.
- **Failure:** a danger `Alert` "We couldn't update prices. Try again." with a **Try again** button outside it; lines keep stored name, Sale Unit and quantity, and no price or summary is shown. The last good quote is kept only to arm the midnight re-quote: its prices stay hidden until a new quote settles, also while **Try again** or any later request is pending. **Try again** moves focus to the h1 (`tabIndex={-1}`) before it disappears for the pending request.
- **Price change:** when a quoted price differs from `seenPrice`, a warn notice "{name} is now ৳X (was ৳Y)." stays for the visit (D5), keeps the first "was" price, shows the latest price, and goes with its line. Because a notice carries prices, it is drawn only while a good quote is shown and lists its line as AVAILABLE: a failure, a pending request after a failure, or an UNAVAILABLE line hides it, and it returns when a good quote settles. A notice whose price returns to its first "was" price is dropped (a recorded refinement of E8/D5). The notice is computed in the response callback with a pure state updater, then `acknowledgePrices` stores the new prices. The notices sit in a `.cart-notices` container that is always rendered with `aria-live="polite"` and no role, so a notice added to it is announced (an alert inserted with its text already in place often is not). Each notice is drawn with the `.alert .alert-warn` markup but without the shared `Alert`'s `role="status"`, so it is announced once, not by two live regions; there is no second copy of the text.
- **Focus after Remove:** the next line's Remove, else the previous line's, else the empty-state heading.
- **Stepper focus:** a focused − reaching 1 or + reaching 99 hands focus to the other stepper button ([`focusOtherStepperButton`](AddToCartButton.tsx.md)) before it becomes `disabled`.
- **Summary:** **Items** and **You save** (always shown, ৳0.00 included). No checkout, delivery, total or sign-in link (E12).

`api` is an optional test seam (`ApiClientOptions`).

## Verification

[`CartView.test.tsx`](../../tests/CartView.test.tsx.md) (U-F34–U-F46, U-F50–U-F54, plus the 1→2→1 generation, Try again focus, stepper focus and midnight retry cases); browser specs `cartPages`, `cartOutage`, `cartRegression`, `cartA11y`.
