# `src/checkout/placementAttempt.ts`

Source: [`src/checkout/placementAttempt.ts`](../../../src/checkout/placementAttempt.ts)

## Purpose

The checkout retry memory (Ticket 25 plan E9): the current `placementId` and the mode it was made in, in `sessionStorage['mediwish.checkout']` as `{"v":1,"placementId":"…","mode":"guest"|"account"}`. Nothing else (no address, total, Tracking Number or password) is stored. This is the one checkout exception to "nothing in web storage" in the [architecture safety rules](../../code-architecture.md#safety-rules).

## Interface

- `readPlacementId(mode)` — the stored id when the record was made in `mode`; a record of the other mode reads as absent and stays stored.
- `storePlacementId(mode, id)` — replaces any record. When storage throws (blocked or full) the record is kept in module memory for this page view and wins over storage until cleared.
- `clearPlacementId(placementId)` — forgets the record when it holds `placementId` (an Order for that id is known, or for a guest nothing was placed with it); a record replaced since then by another checkout of the tab stays.
- A malformed record (not JSON, wrong version, extra keys, upper-case id, unknown mode) reads as absent.
- `placementStorageKey`, `resetPlacementAttemptForTests()`.

When the view clears or keeps the record is described in [`CheckoutView`](CheckoutView.tsx.md).

## Verification

[`tests/placementAttempt.test.ts`](../../tests/placementAttempt.test.ts.md) (U-F4).
