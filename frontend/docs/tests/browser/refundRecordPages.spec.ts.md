# `tests/browser/refundRecordPages.spec.ts`

Source: [`../../../tests/browser/refundRecordPages.spec.ts`](../../../tests/browser/refundRecordPages.spec.ts)

Ticket 36 E2E-36-01 to 03 ([`ticket-36-e2e.md`](../../ticket-36-e2e.md), recorded at T8). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t36`, `@t36-T5`, plus the cross-story tags of each case.

A Moderator records an approved refund from **Refunds to send** with the date a day back and a reference, and the customer reads "Refunded" with the date (01, browser time zone America/Los_Angeles, checked on both pages; **Record refund sent** is the primary action); a second cycle for an account and a guest Order records a short amount with a required note and the rest-closes line; the guest page holds neither Order's references, the guest note nor a staff name after tracking and after a reload (02); invalid amount, date, reference and note send nothing, and a record made by another staff member makes the press stale with the stale alert and one Refund (03).

Each test reads Asia/Dhaka today with `dhakaDay()` (which refuses a start within five minutes of Dhaka midnight) and calls `assertSameDay()` last in its `finally`, so a crossing during the run fails as "crossed Asia/Dhaka midnight; rerun" (an environment block) instead of a stale-date assertion. The [`ticket-36-e2e.md`](../../ticket-36-e2e.md) link resolves once T8 records it.

Void lines live inside the collapsed Payment disclosure, so each check opens it first (`collectionUi(page).openPayment()`).

Written test-first on 2026-12-14; run against the built API and web server on 2026-12-14 and fixed where the test, not the feature, was wrong.
