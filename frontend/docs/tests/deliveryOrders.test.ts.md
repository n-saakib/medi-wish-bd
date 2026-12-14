# `tests/deliveryOrders.test.ts`

Source: [`tests/deliveryOrders.test.ts`](../../tests/deliveryOrders.test.ts)

## Purpose

Ticket 40 U-F1 units of [`deliveryOrders.ts`](../src/lib/deliveryOrders.ts.md): list queries per tab and page; exactly the D14 keys; refused pages (another page, short count, wrong status per tab, extra key) and items (extra or missing key, pickup once Out, another status, priced line, no lines, bad mobile or amount, upper-case id); the pickup body of exactly `{version}`, refusal codes and an answer for another Order.

## Ticket 41 (U-F3)

The key list includes `previousAttempt`; refused `previousAttempt` shapes; the tab order (To deliver first); `recordDelivered` and `recordFailedAttempt` bodies, refusal codes, the strict answer projection (status, next version, non-null `previousAttempt` after Failed) and an answer for another Order.

## Ticket 43

U-F5: the `cancellationRequested` key and bound (true only with Out), the outcome answers carrying `false`, the pickup answer carrying the key. The key list pin now includes it.
