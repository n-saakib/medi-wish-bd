# `tests/browser/dashboardPages.spec.ts`

Source: [`tests/browser/dashboardPages.spec.ts`](../../../tests/browser/dashboardPages.spec.ts)

## Purpose

Ticket 48 E2E-48-01 to 06 ([`ticket-48-e2e.md`](../../ticket-48-e2e.md)). Helpers: [`dashboardSupport.ts`](dashboardSupport.ts.md). Tags: `@t48 @t48-T5`.

The Moderator and Admin journey with deltas of the API baseline (E2E-48-01), the tile and Waiting time drill-downs and the `tab` parameter (02), a failed first load, a failed refresh and a reload (03), server time in two browser zones (04), the real 30 s timer (05) and the Delivery load disclosure (06).

Review corrections (2026-12-19): the 29.8 s window uses the page's own request counter, a routed `500` is captured with its status, the 30 s timer case installs the counter, and the Delivery load rows are asserted cell by cell. Counts in table cells are compared in the page's grouped form (`toLocaleString('en-US')`, so 1,000), as the tile values are.

Written test-first on 2026-12-19; not run (no production code yet).

Fix (2026-12-20): E2E-48-01 step 6 passes `alreadyApproved` to `outOrder` because step 5 approved P in the browser, so every detail read expects `APPROVED`. E2E-48-04 checks the account refund answer against R's `placedAt` 10 days earlier (the aged value), not the stale fixture value.

Fix (2026-12-20): E2E-48-01 step 5 waits for the first Review row before `showRow`, because the tab is pressed before its first page arrives (Chrome read an empty table and stopped with "The Order is not in the REVIEW tab").

Fix (2026-12-21, Ticket 55): E2E-48-02 step 3 waits for the Refunds list after the tile click before pressing Placed. The URL changes first, so the late Refunds answer was read as the Placed one and the table check failed.
