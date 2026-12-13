# `tests/codCollectionContract.test.ts`

Source: [`tests/codCollectionContract.test.ts`](../../tests/codCollectionContract.test.ts)

## Purpose

Ticket 42 W1 shape assertions over [`fixtures/codCollectionContract.json`](fixtures/codCollectionContract.json.md), through `projectStaffOrderDetail` in [`src/lib/staffOrders.ts`](../src/lib/staffOrders.ts.md):

- The C4 not collected payment and the voided `3160.00` plus corrected `320.00` payment project unchanged, oldest first, with the C4 key order; deleted users read as null `actor` and `voidedBy`.
- Malformed variants are refused: a missing or extra key, a method other than COD, an unknown or disagreeing `state`, `collected` or `excess` that disagree with the active entry, a `payable` other than the Order total, money as a number or at another scale, two active entries, a zero amount, a voided entry without a reason, void fields on an active entry, an entry with an extra key and non-list `collections`.
- `recordCollection` and `voidCollection` send exactly the C2 and C3 bodies.

## Ticket 35

The C4 key order now has the six refund keys, and the record answer's `refundable` follows its collected amount.
