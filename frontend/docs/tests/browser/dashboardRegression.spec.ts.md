# `tests/browser/dashboardRegression.spec.ts`

Source: [`tests/browser/dashboardRegression.spec.ts`](../../../tests/browser/dashboardRegression.spec.ts)

## Purpose

Ticket 48 E2E-48-10 to 16 ([`ticket-48-e2e.md`](../../ticket-48-e2e.md)). Helpers: [`dashboardSupport.ts`](dashboardSupport.ts.md). Tags: `@t48 @t48-T6`.

R1 old Orders whatever Reports shows (10), no profile reachable from a drill-down (11), the 30 s schedule, hidden tab and failure rules (12), failure kinds (13), overlapping and out-of-order answers (14), authority and demotion while polling (15) and no identifiers, tracking or money reads (16).

Review corrections (2026-12-19): Reports opens in its own context (the Dashboard's clock is paused context-wide); "exactly one read" counts logical reads and allows the `401` leg in the page counter; the resume-when-due window stops at 19.6 s; the out-of-order case expects the capture order failure, B, A; the invalid-body case uses an unchecked stub; the identifier scan of the page text leaves out the Delivery load's own username.

Written test-first on 2026-12-19; not run (no production code yet).

Fix (2026-12-21): E2E-48-11's profile-key scan of the work-queue answers requires each Delivery load entry to be exactly `username`, `ready` and `out`, and leaves that staff username out. The load lists people whenever any Order in the run schema is Ready or Out, so the old scan failed or passed with the specs that had run before it.

Fix (2026-12-20): E2E-48-16 treats `/api/user/me/cart` (the shell's account-cart sync, which can land after the first page load) as a baseline read, counts only API-origin requests for "no report read" (the site prefetches `/staff/reports` for the shell link), and compares storage with the rotating `MW_REFRESH` value masked (the 10 s test token makes the session refresh).
