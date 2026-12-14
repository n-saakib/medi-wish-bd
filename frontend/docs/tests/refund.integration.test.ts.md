# `tests/refund.integration.test.ts`

Source: [source](../../tests/refund.integration.test.ts).

## Purpose

Ticket 35 **N-35-01** ([`ticket-35-e2e.md`](../ticket-35-e2e.md)), sanity failure path: the refund routes against a running backend at `MEDI_WISH_API_URL` in plain Node with synthetic users and products. Plain `fetch`, so the wire shapes are pinned independently of the `src/lib` refund clients. The harness-free case has a `120_000` ms timeout, each harness case `300_000` ms.

## Behavior

1. **Refusals, always run.** A submit on a random Order id without a Bearer token answers the bounded `401 AUTHENTICATION_REQUIRED` (the positive control); a fresh Customer gets the identical `404 NOT_FOUND`, with their own orders `200` as the positive control, and `403 ACCESS_DENIED` on the Refunds tab.
2. **Account half, needs the harness** (skipped without `MEDI_WISH_TEST_SCHEMA`). A delivered Order is recorded at P; the Customer submits (`REQUESTED`) and a repeat returns the same `requestedAt`; the DeliveryPerson review is `403`; the Moderator approves P; the Customer reads `APPROVED` and the Paid amount; the staff detail is still `COLLECTED` with one collection entry equal to the one before the request, and `orders.version` grew by exactly 2.
3. **Guest half, needs the harness.** A collected guest Order is opened through the lookup; the submit without the `X-XSRF-TOKEN` header is `403`, with it `200` `REQUESTED`, and one request exists.
4. **Excess half, needs the harness.** Recording P plus an excess, with a synthetic note (Ticket 42 OD5), opens a `COLLECTION_EXCESS` request in `PENDING_REVIEW`; voiding the collection at the fresh version withdraws it (`WITHDRAWN`).

Amount and state checks are booleans, so a failure prints no amount.

Written test-first on 2026-12-13. Run results are recorded in [`ticket-35-e2e.md`](../ticket-35-e2e.md).

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) with `tests/refund.integration.test.ts`.

Ticket 36 **N-36-01** (written test-first on 2026-12-14, needs the harness, `300_000` ms): an approved refund is recorded as sent. The Customer's record is `403 ACCESS_DENIED` and changes nothing; the Moderator's is `200`, `no-store`, with the staff `refunded` equal to the approved amount and the entry `COMPLETED`; the same body again is `409 STALE_UPDATE`; the Customer reads `refunded` and the `REFUNDED` state; `orders.version` grew by exactly one for the record. Amounts are compared as booleans, so a failure prints none.
