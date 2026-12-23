# `tests/refund.integration.test.ts`

Source: [source](../../tests/refund.integration.test.ts).

## Purpose

Ticket 35 **N-35-01** ([`ticket-35-e2e.md`](../ticket-35-e2e.md)) and Ticket 36 **N-36-01**: refunds through the real clients against the packaged jar. Every case needs the [test API](browser/testApi.ts.md) harness (skipped without `MEDI_WISH_TEST_SCHEMA`), has a `300_000` ms limit and places its own Order.

## Behavior

1. **One account refund, request to sent.** On an Order collected at its total the Customer asks (`REQUESTED`); the Moderator approves in full (`no-store`): staff still read Collected at the total, because approval moves no money, and the Customer reads `APPROVED` and the Paid amount. The Moderator records the refund as sent (`no-store`; refunded is the approved amount, the entry `COMPLETED`); the same record again is `409 STALE_UPDATE`; the Customer reads `REFUNDED` and the amount.
2. **Guest.** A collected guest Order is opened through the lookup; the submit without the `X-XSRF-TOKEN` header is `403`; `requestTrackedRefund` answers `REQUESTED` with no further request offered, and staff see exactly one request.
3. **Excess cash.** Recording the total plus an excess, with a synthetic note (Ticket 42 OD5), opens a `COLLECTION_EXCESS` request in `PENDING_REVIEW`; voiding the collection withdraws it (`WITHDRAWN`).

Amount and state checks are booleans, so a failure prints no amount. Refusals by role are covered by the backend `RouteAccessIT`.

## Verification

Run it with `npm run test:integration` against the test API, as described on the [test API page](browser/testApi.ts.md). All three cases passed there on 2026-12-24. Earlier recorded results are in [`ticket-35-e2e.md`](../ticket-35-e2e.md).
