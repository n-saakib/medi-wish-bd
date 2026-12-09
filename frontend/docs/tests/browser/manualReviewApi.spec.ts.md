# `tests/browser/manualReviewApi.spec.ts`

Source: [`../../../tests/browser/manualReviewApi.spec.ts`](../../../tests/browser/manualReviewApi.spec.ts)

Ticket 37 T5 API specs against the packaged jar and PostgreSQL; Chrome only (skipped on Edge at run time).

- **API-37-01** (`@cross-34-37`): a flagged Order A is in the Review queue as `PENDING`, a plain Order N is not; the Admin and Moderator details are identical and the reads write nothing (`tableFingerprints`). The Moderator approves: `200`, `APPROVED`, version + 1, still `PLACED`, one entry at revision 1; one `order_reviews` row with a request id, no status change, no new outbox row, accepted values unchanged. A leaves the Review queue and reads Approved under All and Placed; N reads `NOT_REQUIRED` with no reviews.
- **API-37-02** (`@cross-30-37`, `@cross-33-37`): an Admin rejects a guest Order (reason padded with spaces) and an account Order: `REJECTED`, `CANCELLED`, the stripped reason, one `PLACED → CANCELLED` row, one `ORDER_REJECTED` outbox row. The guest's `current` read and the Customer's history list and detail show `CANCELLED` with Tickets 30 and 33's keys and no review key, state or reason; no money moved.
- **API-37-03** (`@security`): approve and reject refuse without a token (`401`), for a Customer (`403`), an unknown id (`404`), a blank reason (`400`), `text/plain` (`415`) and a stale version (`409 STALE_UPDATE`), writing nothing; then one approval succeeds.

Tags `@t37`, `@t37-T5`. Written test-first on 2026-12-09: fails at the first Review-queue read (`400`) or approve/reject call (`404`).
