# `tests/mergeNotice.test.ts`

Source: [`tests/mergeNotice.test.ts`](../../tests/mergeNotice.test.ts)

## Purpose

jsdom unit coverage for the [merge notice](../src/cart/mergeNotice.ts.md): T24 U-F21 capped, unavailable, full and price items in guest order with the guest tab's names, and nothing stored for a clean merge; T24 U-F22 the stored value round-trips, is cleared, and is ignored when malformed (version, kind, item list, 160/80-character bounds, money, 101 items) with unknown keys dropped; once shown it is no longer stored and it leaves memory after `/cart` unless shown again at once; T24 U-F23 a replayed outcome gives the same items.
