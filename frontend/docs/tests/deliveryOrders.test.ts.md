# `tests/deliveryOrders.test.ts`

Source: [`tests/deliveryOrders.test.ts`](../../tests/deliveryOrders.test.ts)

## Purpose

Ticket 40 U-F1 units of [`deliveryOrders.ts`](../src/lib/deliveryOrders.ts.md): the list query and page; exactly the D14 keys; refused pages (another page, short count, an On the way Order on the Ready tab, extra key, more items than the size) and items (extra key, pickup once Out, priced line, no lines, bad mobile or amount, upper-case id); the pickup body of exactly `{version}`, a `409` refusal and an answer for another Order.

## Ticket 41 (U-F3)

The key list includes `previousAttempt`; refused `previousAttempt` shapes; `recordDelivered` and `recordFailedAttempt` bodies, a `409` refusal, the strict answer projection (status, next version, non-null `previousAttempt` after Failed) and an answer for another Order.

## Ticket 43

U-F5: the `cancellationRequested` key and bound (true only with Out) and the outcome answers carrying `false`. The key list pin includes it.

## Contract examples

Every delivery item and outcome answer of the Ticket 41 and 43 contract fixtures passes its projection unchanged, and the Ticket 41 answers are refused as list items.
