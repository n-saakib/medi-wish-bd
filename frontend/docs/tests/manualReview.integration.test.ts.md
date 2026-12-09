# `tests/manualReview.integration.test.ts`

Source: [source](../../tests/manualReview.integration.test.ts).

## Purpose

Ticket 37 **N-37-01** ([`ticket-37-e2e.md`](../ticket-37-e2e.md)), sanity failure path: the review routes against a running backend at `MEDI_WISH_API_URL` in plain Node, with synthetic Users, Category and Product. Plain `fetch` with a Bearer token, because `src/lib` has no review client before T3. Each case has an explicit `120_000` ms timeout.

## Behavior

1. **Refusals, always run.** Approving a well-formed random Order id without a Bearer token answers the bounded `401 AUTHENTICATION_REQUIRED` (exactly `code`, `message`, `requestId` equal to `X-Request-ID`, `no-store`); this is the positive control, since before the route exists and is CSRF-exempt CSRF answers `403`. A fresh Customer on the same call gets `403 ACCESS_DENIED` (passes today through CSRF, so not the control).
2. **Blank reason, approve and stale approve, needs the test API harness** (skipped when `MEDI_WISH_TEST_SCHEMA` is unset, because it uses `grantRole`). An Admin creates a MEDICINE Product with `requireValidation: true`; a fresh Customer without an email orders it; a Moderator pages the Review queue (`?review=PENDING`) to it (`PLACED`, `PENDING`), reads the detail (no reviews), rejects with a whitespace-only reason (`400 INVALID_REQUEST`, the reason not echoed, the Order still pending at the same version), approves (`200`, `APPROVED`, version + 1, one approval at revision 1 naming the Moderator), and a second approval with the old version answers `409 STALE_UPDATE`.

Written test-first on 2026-12-09.

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) with `tests/manualReview.integration.test.ts`.
