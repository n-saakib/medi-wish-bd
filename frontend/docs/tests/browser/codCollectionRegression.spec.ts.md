# `tests/browser/codCollectionRegression.spec.ts`

Source: [`../../../tests/browser/codCollectionRegression.spec.ts`](../../../tests/browser/codCollectionRegression.spec.ts)

Ticket 42 E2E-42-11, 13, 14, 15 ([`ticket-42-e2e.md`](../../ticket-42-e2e.md)). Helpers: [`codCollectionSupport.ts`](codCollectionSupport.ts.md).

Tags: `@t42`, `@t42-T6` and `@concurrency`, `@recovery`, `@security`, `@cross-08-42`.

- **E2E-42-11.** A records; M's stale page records a different amount: `409`, the stale alert, A's entry, one row.
- **E2E-42-13.** A held double press sends one request; a lost record answer and a lost void answer each reload and say "Your change went through." with one POST.
- **E2E-42-14.** A demoted Moderator's submit answers `401` and goes to sign-in with no row; an Admin records the Order.
- **E2E-42-15.** The amount, markup note and reason, recipients and Tracking Numbers stay out of URLs, titles, storage, console, the API log and customer or guest answers; every Order answer is `no-store`.

Row and total comparisons go through `expectSame` (booleans), so a failure prints no amount, note or reason.

Written test-first on 2026-12-10; not yet run against a server.

Ticket 38 merge fix (2026-12-13): E2E-42-15 checks the API log slice without its `@timestamp` fields. The amounts it records (for example 43.56 on a 36.25 Order) matched a timestamp's seconds (`13:46:43.563Z`), an intermittent false positive.
