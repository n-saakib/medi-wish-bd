# `tests/CartView.test.tsx`

Source: [`tests/CartView.test.tsx`](../../tests/CartView.test.tsx)

## Purpose

Mounted jsdom coverage for [`CartView`](../src/cart/CartView.tsx.md) (Ticket 23) with fake timers and a fake quote route built from `cartQuoteBody` (answering at once, held until the test answers, or held while ignoring the abort):

- U-F34 server render and hydration show loading, never the empty state, and request nothing before the 300 ms delay; U-F35 the empty state.
- U-F36 lines and summary exactly as quoted, with the line image; U-F37 the price-change notice under `StrictMode` keeps the first "was" price across re-quotes and goes with its line; U-F38 acknowledging sends no new quote; U-F39/U-F52 an unavailable line and the AVAILABLE-only name link; U-F51 a silent name and Sale Unit refresh.
- U-F37 also checks that the notices' polite live region (no role) is in place, empty, before the quote and receives the notice, that the notice inside has no role of its own, and that the line thumbnail is inside an `aria-hidden` wrapper.
- U-F40 a failed quote and Try again, which leaves focus on the h1; U-F54 a price notice is hidden during a failure, a pending Try again and beside an UNAVAILABLE line, and returns with a good quote; U-F53 after a good quote and then a failure, no `৳` appears while Try again is pending, and the new quote's price shows when it settles; U-F41 a mismatched quote; U-F42 a stale answer; U-F43 a removed line does not return; U-F44 the 300 ms debounce and the pending state; U-F45 an aborted request is not an error; quantities edited back (1→2→1) wait for their own quote instead of reusing an earlier failure or success.
- U-F46 the Remove icon button and focus after Remove; the stepper bounds; a focused stepper button that disables itself hands focus to the other one.
- U-F50 tab visibility and the Asia/Dhaka midnight (plus the 5 s margin) each re-quote once, and an empty cart adds no tab listener and arms no timer; a device clock 30 days behind the API arms no midnight re-quote; a midnight re-quote answering the same `pricedOn` retries each minute at most 10 times and stops once `pricedOn` moves; a `pricedOn` already past arms no timer; emptying the cart cancels the timer.

**Ticket 25 U-F13.** A `/api/checkout/delivery-fee` route answers at once, is held, or fails. U-F36 now expects Delivery ৳17.25, the Total and the Checkout link; a separate group covers the ready summary, Total and Checkout hidden while the fee is held or failed and while the quote is pending, no link without an AVAILABLE line, and no fee read for an empty cart.

**Ticket 24.** U-F36 now expects no checkout, delivery or total wording (`/Checkout|Delivery|Total/`) rather than no "Sign in", because the guest summary now offers **Sign in**. The signed-in view is covered in [`accountCartView.test.tsx`](accountCartView.test.tsx.md).
