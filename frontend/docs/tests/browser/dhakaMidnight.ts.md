# `tests/browser/dhakaMidnight.ts`

Source: [`../../../tests/browser/dhakaMidnight.ts`](../../../tests/browser/dhakaMidnight.ts)

Shared browser-test helper, not a spec. Many fixtures name today's Asia/Dhaka date (a Discount that starts today, a report day), so they must not start where Dhaka midnight (18:00 UTC, UTC+6, no DST) could fall inside them. [`assertAwayFromDhakaMidnight`](discountSupport.ts.md) refuses 17:55–18:05 UTC; this file owns that window and lets a run wait it out.

- `msUntilAwayFromDhakaMidnight(now = new Date())` returns 0 outside the window (17:55:00.000 to 18:05:00.000 UTC, both ends inclusive) and otherwise the milliseconds until a second past its end. Pure apart from the clock; covered by `tests/discountSupport.test.ts`.
- `waitUntilAwayFromDhakaMidnight({ extendTimeout = true })` waits that long. Called in a test or hook it adds the wait to that test's timeout (`test.info().setTimeout`); a fixture with its own timeout passes `extendTimeout: false`.

Why: the `browser` job runs Chrome and then Edge for over two hours in one day, so a run starts crossing 17:55–18:05 UTC about one run in ten. CI run 8 (2026-12-21) crossed it at the start of the Edge project and 31 Edge tests failed in the guard (`discountSupport.ts:74`) before they began. Waiting costs at most about ten minutes and only in such a run.

Use: the automatic `dhakaMidnightClear` fixture of [`catalogSupport.ts`](catalogSupport.ts.md) (which `cartSupport.ts` extends) waits before every test of the specs that use it. `beforeAll` hooks run before test fixtures, so those that reach the guard (the Bangla sweep and accessibility specs, the home offers, Most Sold, search, storefront and cart API specs) call `waitUntilAwayFromDhakaMidnight()` themselves, after their `test.setTimeout`. The guard stays in the helpers as a check, so a test that starts before the window and runs into it still fails clearly.
