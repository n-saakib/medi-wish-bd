# `tests/deliveryOrders.test.ts`

Source: [`tests/deliveryOrders.test.ts`](../../tests/deliveryOrders.test.ts)

## Purpose

Ticket 40 U-F1 units of [`deliveryOrders.ts`](../src/lib/deliveryOrders.ts.md): list queries per tab and page; exactly the D14 keys; refused pages (another page, short count, wrong status per tab, extra key) and items (extra or missing key, pickup once Out, another status, priced line, no lines, bad mobile or amount, upper-case id); the pickup body of exactly `{version}`, refusal codes and an answer for another Order.
