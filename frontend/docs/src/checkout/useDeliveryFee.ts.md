# `src/checkout/useDeliveryFee.ts`

Source: [`src/checkout/useDeliveryFee.ts`](../../../src/checkout/useDeliveryFee.ts)

## Purpose

`useDeliveryFee(api?, enabled = true)` reads the Delivery Fee with [`loadDeliveryFee`](../lib/checkout.ts.md) once `enabled` (a cart with lines), from an effect, so the browser always asks the API and the server HTML holds no fee. It returns `{ fee, failed, loading, reload }`: `fee` is the last good value (kept while `reload()` reads again), `failed` is true only for the current attempt, `loading` while a read of the current attempt is on its way (checkout holds its `CHECKOUT_CHANGED` alert and Place order on it). Shared by the `/cart` summary ([`CartView`](../cart/CartView.tsx.md)) and [`CheckoutView`](CheckoutView.tsx.md).

## Verification

Covered through [`CartView.test.tsx`](../../tests/CartView.test.tsx.md), [`accountCartView.test.tsx`](../../tests/accountCartView.test.tsx.md) and [`CheckoutView.test.tsx`](../../tests/CheckoutView.test.tsx.md).
