# `tests/browser/refundRecordRegression.spec.ts`

Source: [`../../../tests/browser/refundRecordRegression.spec.ts`](../../../tests/browser/refundRecordRegression.spec.ts)

Ticket 36 E2E-36-04 and 10 to 13 ([`ticket-36-e2e.md`](../../ticket-36-e2e.md), recorded at T8). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t36`, `@t36-T6`, plus `@regression`, `@concurrency`, `@recovery` or `@security` per case.

A recorded Refund brings back **Request a refund**, blocks the void with the refunded line and never moves the collected money, across two cycles (04); a double press sends one request, a lost answer says "Your refund record went through.", a failure before the server and a 500 that never reached it are recoverable by a second press, a 500 after the server committed reads as went-through, each uncertain failure is awaited through its detail reload and shows a failure other than the invalid-input message; a 400 shows `refundCopy.recordBadRequest`, sends no detail reload and keeps the typed values including a non-default date (the Order's collection is moved 3 days back) (10); L, a signed-out caller, K, D1, a demoted Moderator and the Order's own staff record nothing, and the own-Order refusal body equals D1's (11); a markup reference and a line-break note (both lines checked) render as text on the staff detail only, and no reference, note, date or log-secret amount reaches a URL, title, storage, console or the API log; every Order answer is `no-store` (12); a refused "Refund sent" SMS is listed as not delivered and leaves the Refund and the customer view unchanged (13).

Each test reads Asia/Dhaka today with `dhakaDay()` (which refuses a start within five minutes of Dhaka midnight) and calls `assertSameDay()` last in its `finally`, so a crossing during the run fails as "crossed Asia/Dhaka midnight; rerun" (an environment block) instead of a stale-date assertion. The [`ticket-36-e2e.md`](../../ticket-36-e2e.md) link resolves once T8 records it.

Void lines live inside the collapsed Payment disclosure, so each check opens it first (`collectionUi(page).openPayment()`). The Customer and DeliveryPerson redirect step first waits until sign-in has settled, as Ticket 35's sibling step does.

Written test-first on 2026-12-14; run against the built API and web server on 2026-12-14 and fixed where the test, not the feature, was wrong.
