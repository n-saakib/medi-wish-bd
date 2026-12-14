# `tests/refundContract.test.ts`

Source: [`tests/refundContract.test.ts`](../../tests/refundContract.test.ts)

Ticket 35 W1: the A2 to A7 examples of [`refundContract.json`](fixtures/refundContract.json.md) run through the real clients and projections. Every customer payment (including both `paid: null` shapes and the earlier rejection of an excess request) is read exactly and in key order as an account detail and as a tracked Order; every staff payment is read exactly in the twelve-key order with the ten-key entries; the submit body is sent as `{"reason"}` on the account and guest routes; the two review bodies and `?refund=PENDING&page=0` are sent as written. Merge with Ticket 39 (2026-12-14): the staff summary of the repriced detail carries `originalTotal` (`1040.00`), as Ticket 39's `projectStaffOrderDetail` requires.

## Ticket 36

Key orders include `refunded`, `refundedOn` and the entry's `refund`; the approved entry's floor is the A5 value.
