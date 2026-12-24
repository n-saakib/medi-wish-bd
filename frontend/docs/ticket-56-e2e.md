# Ticket 56 E2E and higher-level tests

Verify complete launch journeys and failure recovery. Worktree `worktrees\ticket-56-launch-verify-bb3603`, branch `ticket-56-launch-verify`.

**Authority.** The implementation plan (`56-implementation-plan.md`) owns files, commands and scope; the e2e test plan (`56-e2e-test-plan.md`) owns case ids, steps and expected results (both in `.scratch/launch-reconciliation/ticket-drafts/56 - Verify complete launch journeys and failure recovery/`). Backend cases (restart and route inventory ITs) live under `backend/` and are recorded in the [backend index](../../backend/docs/index.md).

## Cases and specs

| Case | Spec | Proves |
| --- | --- | --- |
| U-56-01 | [`releaseBaseline.test.ts`](tests/releaseBaseline.test.ts.md) with [`releaseBaseline.json`](tests/fixtures/releaseBaseline.json.md) | every spec story maps to existing tests that still exist, or to a recorded exclusion |
| E2E-56-01, 56-02, 56-04 (with X-56-01) | [`launchJourney.spec.ts`](tests/browser/launchJourney.spec.ts.md) | the guest, account and Bangla launch journeys and the secret and log gate |
| A-56-01 | [`launchA11y.spec.ts`](tests/browser/launchA11y.spec.ts.md) | the launched Order pages at 360 and 1280 px in `en` and `bn` |

## Commands

From `frontend/` (the browser runs need the machine test lock, `D:\Web Dev\medi-wish-bd\.scratch\test-run-lock`, taken atomically and removed only by its owner):

```
npx tsc --noEmit
npx eslint tests/browser/launchJourney.spec.ts tests/browser/launchA11y.spec.ts tests/releaseBaseline.test.ts
npx vitest run --project unit tests/releaseBaseline.test.ts
node tools/browser-test.ts --project=chrome --grep "@t56"
node tools/browser-test.ts --project=msedge --grep "E2E-56-01|E2E-56-02|A-56-01"
```

## Deviations from the case text

- K's saved default address (56-02 step 2) is added through the API; the address form is not what the case checks.
- K's cart for Order B (56-02 step 2) is seeded through the API; Order A emptied the cart and the cart pages are not what the case checks.
- The closed account's profile (56-02 step 8) is read through the API as the Admin; the 404 and its code are the check.
- The three-unit guest cart (56-01 step 2) is placed by this spec's own steps; the shared browser placement helper adds one unit.
- The notice order (56-01 step 14, 56-02 step 8) is checked as an ordered subsequence of the Order's outbox events, so unrelated events do not fail it.
- The X-56-01 gate gets the `settingAdmin` Admin's access token (56-01) but not its password: the helper returns only the session. Every other password and session the journeys use is registered.
- Staff contexts that `staffContext` signs in before the gate attaches reload once so the gate sees a refreshed access token (their very first access token and the refresh cookie it replaced are not collected). Customer and DeliveryPerson contexts are attached before the sign-in (`watchedUser`), so theirs are.
- E2E-56-04 runs on Chrome only through `test.skip` on the project name.
- The accessibility check skips the password dialog on the account Order's staff detail (it has no password section) and records an annotation.
- U-56-01 cites E2E-51-01 and 51-05 for story 52, and the sweep-only E2E-47-02 for story 39 (marked "sweep run only").
- E2E-56-01 step 7 has no extra Ready refusal at the current version: Ready needs only a Confirmed Order (review gates pick-up, not Ready), so a revised, re-pending Order can still be marked ready; the stale tab's refusal is the check.
- E2E-56-04 step 5 compares the Bangla staff detail's amounts with the English staff detail's (the Moderator's own page); the guest's Bangla refund chips are checked for 20.00 on their own, not against the English figures.
- E2E-56-01 step 13 does not reload every page: the report and Dashboard are read again through the API, and the Admin's page opens the Reports page afresh, which is the reload the case needs.
- The X-56-01 gate also records every `MW_REFRESH`, `MW_GUEST_ORDER` and `MW_GUEST_CHECKOUT` value from each API `Set-Cookie` answer, so replaced and cleared session cookies are scanned too; the cookies still alive are read again at the end.
- E2E-56-01 step 14 counts captured SMS only (one per guest notice), so the password email cannot stand in for a missing notice.
- The X-56-01 gate was shown able to fail by planting one value (see the verification record); the planted line was removed.

## Verification record

Round-5 re-run, 2026-12-23, branch `ticket-56-launch-verify` on base `c7d1ad53` (uncommitted), cluster 55433, machine lock held and removed afterwards, run-owned database role dropped afterwards. `npx tsc --noEmit` and `npx eslint` on the three files exit 0; `npx vitest run --project unit tests/releaseBaseline.test.ts` passes 7 of 7 (its id check now reads case titles only; all 113 file/id pairs still have a title line).

- Backend: `.\mvnw.cmd -o verify "-Dit.test=LaunchRestartIT,ReleaseRouteInventoryIT" "-Dtest=NONE" ...` from `backend/` — IT-56-01 1 passed, IT-56-02 3 passed, 0 failed, BUILD SUCCESS (the earlier report predated the last save of `ReleaseRouteInventoryIT`).
- Chrome: `node tools/browser-test.ts --project=chrome launchJourney.spec.ts launchA11y.spec.ts` — 9 passed, 0 failed, 0 skipped, 0 flaky (E2E-56-01, 56-02, 56-04, and A-56-01 x3 pages x 2 locales).
- Edge was not re-run after the round-5 edits; its earlier result (`--grep "E2E-56-01|E2E-56-02|A-56-01"`, 8 passed on the previous revision of the specs) predates them.
- X-56-01 can fail: with `k.password` temporarily written to the console before the E2E-56-02 gate, the gate failed with "a secret appears in a URL, title, storage or the console" (Chrome, `--grep "E2E-56-02"`; earlier run, before the gate read all contexts' pages and polled first); the line was removed and the spec restored.
- No product defect found.

## Broken-rule proofs

2026-12-23, branch `ticket-56-launch-verify` at `9e25c9b8`, cluster 55433 under the machine lock, run-owned database role dropped afterwards. Each new Ticket 56 test was run once against one temporary test-side mutation (a wrong expectation, fixture row or injected element; no product code) and had to fail for the intended reason; the file was then restored with `git checkout -- <file>` (`git status --short` and `git diff` empty after each). The Maven and browser runs stopped at the mutated assertion; none of the failures is a timeout or an environment block.

| Test | Mutation (temporary) | Observed failure | Restored |
| --- | --- | --- | --- |
| U-56-01 | `releaseBaseline.json`: story 1's `E2E-25-01` renamed to the invented `E2E-25-99` | "points every test at an existing, non-demo file that has a case title naming its id": `E2E-25-99 appears in frontend/tests/browser/checkoutPages.spec.ts: expected false to be true` (1 failed, 6 passed) | yes |
| E2E-56-01 | `launchJourney.spec.ts:411` expected guest Order total `95.25` -> `95.26` | failed at the placement-total assertion (line 411, inside the step opening at line 401); 0 passed, 1 failed | yes |
| E2E-56-02 | `launchJourney.spec.ts:640` "no code field on registration" `toHaveCount(0)` -> `toHaveCount(1)` | failed at line 640 (inside the step opening at line 632); 0 passed, 1 failed | yes |
| E2E-56-04 | `launchJourney.spec.ts:876` expected Bangla dialog title built with `tn + 'X'` | failed at the dialog-title assertion (line 877, inside the step opening at line 864); 0 passed, 1 failed | yes |
| A-56-01 | `launchA11y.spec.ts` guest tracking page (`en`): a 20 x 20 px `button` injected into `main` through `page.evaluate` before `expectTargetSizes` | `expectTargets` failed on the target height (`cartSupport.ts:575`, below 44 px); 0 passed, 1 failed | yes |

Chrome runs: `node tools/browser-test.ts --project=chrome <file> --grep <id>` (for A-56-01 `--grep "guest tracking page \(en\)"`); the unit run: `npx vitest run --project unit tests/releaseBaseline.test.ts`. The backend proofs are recorded in the [backend index](../../backend/docs/index.md#ticket-56-launch-journeys-and-failure-recovery-backend-tests). The X-56-01 proof is in the verification record above.
