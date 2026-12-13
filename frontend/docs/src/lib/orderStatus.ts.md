# `src/lib/orderStatus.ts`

Source: [`src/lib/orderStatus.ts`](../../../src/lib/orderStatus.ts)

## Purpose

The Order status vocabulary shared by [`checkout.ts`](checkout.ts.md) and [`orders.ts`](orders.ts.md). Moved out of `orders.ts` in Ticket 38 so `checkout.ts` (a placed Order may already be cancelled, D18) can check the status without the two modules importing each other; `orders.ts` re-exports both names, so its other callers are unchanged.

## Interface

- `OrderStatus`: `PLACED` | `CONFIRMED` | `READY_FOR_DELIVERY` | `OUT_FOR_DELIVERY` | `FAILED_DELIVERY` | `DELIVERED` | `RETURNED` | `CANCELLED`.
- `isOrderStatus(value)`: whether `value` is one of those strings.

## Verification

Through [`tests/orders.test.ts`](../../tests/orders.test.ts.md) and [`tests/checkout.test.ts`](../../tests/checkout.test.ts.md).
