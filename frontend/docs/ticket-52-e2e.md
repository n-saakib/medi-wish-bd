# Ticket 52 E2E and higher-level tests

Show failed customer notifications in staff Order workflows. Worktree `worktrees\ticket-52-notification-failures`, branch `ticket-52-notification-failures`, cut from `dev` at `ca5c69e`.

**Authority.** The case content, ids, tags and commands are owned by the ticket's `52-e2e-test-plan.md`; the behavior contract (routes, payloads, status mapping, pinned copy in section 8) by `52-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/52 - Show failed customer notifications in staff Order workflows/`). On any conflict the implementation plan wins and this page is updated. Backend ITs (IT-52-01…09, R-52-01…04) live under `backend/` and are recorded in the [backend index](../../backend/docs/index.md).

## Cases and specs

| Case | Spec | Proves |
| --- | --- | --- |
| API-52-01 to API-52-05 | [`notificationFailuresApi.spec.ts`](tests/browser/notificationFailuresApi.spec.ts.md) | read and list shapes, refusals without leaks, no mutation or payload, the Bearer-only acknowledge and (after Ticket 41) the 200-triple and 16 KiB follow-up bounds on the packaged jar (Chrome only) |
| E2E-52-01 to E2E-52-09 | [`notificationFailuresPages.spec.ts`](tests/browser/notificationFailuresPages.spec.ts.md) | the Failed messages tab, alert and section; a failed read with Try again; pending, uncertain, no-contact and other events; the optional real retry (E2E-52-04); wrong actors; Mark followed up; after Ticket 41 the largest Order in two clicks (07), repeated notices per occurrence (08) and the Delivered, Delivery failed and Returned notices (09) |
| E2E-52-11 to E2E-52-14 | [`notificationFailuresRegression.spec.ts`](tests/browser/notificationFailuresRegression.spec.ts.md) | no replay control or payload; private data out of every client and log surface; freshness across a refresh and a version change; a demoted Moderator |
| E2E-52-20 | [`notificationFailuresSmoke.spec.ts`](tests/browser/notificationFailuresSmoke.spec.ts.md) | smoke (Sanity) |
| E2E-52-21 | [`notificationFailuresA11y.spec.ts`](tests/browser/notificationFailuresA11y.spec.ts.md) | keyboard, a named polite alert, 44 px targets, 375/1280 px |
| E2E-52-30 | [`notificationFailuresDemo.spec.ts`](tests/browser/notificationFailuresDemo.spec.ts.md) | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-52-01 | [`customerMessages.integration.test.ts`](tests/customerMessages.integration.test.ts.md) | the failure path under the harness; the Customer's `403` is now in [`refusals.integration.test.ts`](tests/refusals.integration.test.ts.md), the anonymous `401` and the DeliveryPerson's `403` are `RouteAccessIT` |

Helpers: [`notificationFailuresSupport.ts`](tests/browser/notificationFailuresSupport.ts.md) and [`notificationFailureSeeds.ts`](tests/browser/notificationFailureSeeds.ts.md), unit-checked by [`notificationHelpers.test.ts`](tests/notificationHelpers.test.ts.md). Edited for Ticket 52: [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md) (the Failed messages tab), [`apiSession.ts`](tests/browser/apiSession.ts.md) (`PATCH` and `DELETE`), and the Ticket 34 and 37 private-data checks ([`staffOrdersRegression.spec.ts`](tests/browser/staffOrdersRegression.spec.ts.md), [`manualReviewRegression.spec.ts`](tests/browser/manualReviewRegression.spec.ts.md)), which now allow the customer-messages path as an Order id segment.

## Verification after the Ticket 41 amendment (2026-12-11 and 2026-12-12)

Revision `df02a02` (frontend and backend; the jar `backend/target/medi-wish.jar` was rebuilt at that revision and not rebuilt since). Native Windows, test cluster 55433 (shared, left running), `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433`. The harness created and dropped its own `mw_browser_*` role per run. The runs crossed midnight; the Node block ran on 2026-12-12.

**Environment (not failures).**
- Ports 3115 and 18115 were free, so no port shift was used.
- `npm run build` (Turbopack) fails in a worktree whose `node_modules` is a junction. The runs used a temporary, uncommitted `playwright.config.ts` whose web server built with `npx next build --webpack`; the file was restored with `git checkout` afterwards and no config change is committed.

**Results (no code change was needed; every failure below was rerun or is pre-existing).**

| Check | Command | Chrome | Edge |
| --- | --- | --- | --- |
| Ticket 52 | `npx playwright test --grep "@t52"` | 20 passed, 1 skipped (E2E-52-30: no `MEDI_WISH_DEMO_DIR`) | 14 passed, 7 skipped (API-52-01 to 05 and E2E-52-07, Chrome only by design; E2E-52-30) |
| Ticket 41 and the cross cases | `npx playwright test --grep "@t41\|@cross-41-52"` | 21 passed, 1 skipped (E2E-41-30 demo) | 16 passed, 6 skipped (API-41-01 to 03, API-52-05, E2E-52-07 Chrome only; E2E-41-30) |
| Tickets 34, 37, 40 | `npx playwright test --grep "@t34\|@t37\|@t40"` | all passed | 1 failed: E2E-40-01 hit its 420 s timeout in the long group run; rerun alone `npx playwright test dispatchPages --grep "E2E-40-01"` passed in Chrome and Edge (2 passed). Together 82 passed, 13 skipped, 1 failed (rerun green) |
| Staff roles, privacy | `npx playwright test staffRoles privacy` | 120 passed across both browsers | |
| Node integration | the `startTestApi` block of the plan, section 15 | N-52-01 2/2; orderNotifications, staffOrders, manualReview, deliveryOrders, deliveryOutcomes and operationalSignals integration files 6 files, 11 tests passed; `npm run probe` exit 0 | |
| In-app browser re-check at `a3b5ba3` (2026-12-12; synthetic data, test API and `next start` on 3415, port shift 300 because 3315/18315 were busy) | Moderator: a retried Order (Ticket 41 failed attempt + Arrange retry) lists nine rows with the two "Out for delivery" SMS rows and "Delivery failed" rows separate; three open (refused, uncertain, couldn’t be sent) give "3 customer messages weren’t delivered. Call the customer on … The Order itself is unchanged."; one **Mark followed up** marks all three (three "Followed up by" lines), the alert goes and focus moves to the **Customer messages** summary. A Delivered Order and a Returned Order show "“Delivered” SMS wasn’t delivered…" and "“Returned” SMS wasn’t delivered…" with rows labelled Delivered and Returned. Console: only the expected pre-sign-in 401. The run's role and directories were dropped by hand after stopping it |

**Not caused by Ticket 52.** E2E-40-01 timing out once at 420 s on Edge under the long group run (the same load sensitivity as E2E-45-10, recorded below for the earlier run); it passes alone.

**Not run.** E2E-52-30 and E2E-41-30 (the demonstrations need `MEDI_WISH_DEMO_DIR`); the `@t33|@t30|@t45|@t32|@t26` group (not requested for this run; E2E-32-02 is a known Chrome failure on `dev`); `npm run verify` and `npm run test:integration` in full (story close); the post-merge sanity set.
## Post-merge sanity on `dev` (2026-12-12)

Ticket 52 was merged into `dev` as `95685b2` (dev had not moved since Ticket 41's `c830a68`). The jar was rebuilt (`mvnw -o -DskipTests package`, exit 0), with `TEST_DB_PORT=55433` and default ports 3115/18115 free:

- E2E-52-20 (`npx playwright test --project=chrome --project=msedge --grep E2E-52-20`): 2 passed (Chrome, Edge).
- N-52-01 (the then `notificationFailures` integration file with `-t N-52-01` against the started test API): 2 passed.
- `npm run probe`: exit 0.

Only the sanity set ran after the merge, as the loop requires. The full cumulative suite was not run.

## Full story run on `dev` (2026-12-12 and 2026-12-13)

At the user's request, the story's full unit, integration and browser suites ran on `dev` `95a9373`. They used cluster 55433, a throwaway role (dropped) and the default ports 3115/18115.

- Backend (`mvnw -o verify`): 1870 units passed. Of 1012 ITs, 1010 passed, 1 was skipped and 1 failed: `GuestPasswordEmailIT.theChangesetAppliesAndItsChecksHold`.
  - That failure predates Ticket 52. The Ticket 32 test migrates to the latest changeset and expects `orders` rows unchanged, but Ticket 40's `040-dispatch` adds three nullable `orders` columns.
  - `052-notification-follow-up` alters only `notification_deliveries`.
- Frontend:
  - `npm run lint` and `npm run typecheck` were clean.
  - `npm run test:unit` passed 3131 of 3132. `HeaderSearch` "sends a stored query only once the input is focused" failed while the backend suite ran in parallel, then passed 4 of 4 runs alone (16/16 each). It is load-sensitive and not a Ticket 52 file.
- Frontend integration (`vitest --project integration` against the started test API): 28 files passed and 1 skipped; 50 tests passed and 6 skipped.
- `@t52` on Chrome and Edge with `MEDI_WISH_DEMO_DIR` set: 36 passed, 6 skipped (API-52-01–05 and E2E-52-07 are Chrome-only).
  - Demo E2E-52-30 wrote 7 PASS steps per browser at revision `95a9373`.

Not run: the full cumulative browser suite of every ticket.

## Earlier verification (2026-12-10, before the Ticket 41 amendment)

Final revision `83177bc` for the frontend (backend code unchanged since `00709cf`; see the [backend index](../../backend/docs/index.md) for the Maven results). Native Windows, test cluster 55433 (shared, left running), one throwaway `TEST_DB_*` role dropped afterwards. The jar was rebuilt with `.\mvnw.cmd -o -q -DskipTests package` at `00709cf` (SHA-256 `01C2055FF97E3EA74C3535BC1FCD29A7F708DA7B20A5B7A1BA221B83A44544BD`).

**Environment.**
- Another session held ports 3115 and 18115, so every browser and Node run used `MEDI_WISH_TEST_PORT_SHIFT=100` (3215 and 18215); no port change is committed.
- `npm run build` (Turbopack) fails in a worktree whose `node_modules` is a junction ("Symlink [project]/node_modules is invalid, it points out of the filesystem root"). The runs used a temporary, uncommitted `playwright.config.ts` whose web server built with `npx next build --webpack`; the file was restored afterwards.

**Results.**

| Check | Command | Result |
| --- | --- | --- |
| Types and lint | `npx tsc --noEmit`; `npx eslint src tests --max-warnings 0` | both clean |
| Unit project | `npx vitest run --project unit` with the `TEST_DB_*` role set | 114 files, 2937 tests passed |
| Unit project, no `TEST_DB_*` | the same command with the variables unset | 108 files passed, 6 failed (17 tests): the `*Support` files `addressSupport`, `checkoutSupport`, `dispatchSupport`, `manualReviewSupport`, `orderHistorySupport`, `staffOrdersSupport` throw "Browser tests require explicit loopback TEST_DB_HOST and TEST_DB_PORT"; the same six files pass 203/203 with the variables set. The cause is the environment only, not Ticket 52 |
| Ticket 52 browser | `npx playwright test --grep "@t52"` at `09c0430` | Chrome 16 passed, 1 skipped (E2E-52-30: no `MEDI_WISH_DEMO_DIR`); Edge 12 passed, 5 skipped (API-52-01 to 04, Chrome only, and E2E-52-30) |
| Ticket 34, 37, 40 | `npx playwright test --grep "@t34\|@t37\|@t40"` | 79 passed, 13 skipped, 4 failed: E2E-34-14 and E2E-37-14 in both browsers (see below). After `83177bc` the four passed when rerun (83 passed in all) |
| Ticket 33, 30, 45, 32, 26 | `npx playwright test --grep "@t33\|@t30\|@t45\|@t32\|@t26"` | 119 passed, 9 skipped, 2 failed (see below) |
| Staff roles, privacy | `npx playwright test staffRoles privacy` | 120 passed |
| Node integration | the `startTestApi` block of the plan, section 15 | N-52-01 2/2, the five integration files 9/9, `npm run probe` exit 0 |
| In-app browser walk-through at `c9cb3e9` (synthetic data, test API and `next start` on 3315, port shift 200) | Moderator: the **Failed messages** tab sits between Ready and All and lists the five affected Orders newest first (the still-retrying Order is absent); the uncertain SMS Order shows the alert with the delivery mobile and one secondary **Mark followed up** while **Confirm order** stays primary; marking it removes the alert, moves focus to the **Customer messages** summary, shows "Followed up by <moderator>, <time>" and drops the Order from the tab (4 left); the local-failure, no-email and refused cases read "Couldn’t be sent", "No email on file" and "Refused by the provider — check the contact details". Admin sees the same body, including the follow-up record. 375 px: no page overflow. Console: only the expected pre-sign-in 401. The tabs do not read `?messages=` from the URL, the same as every existing tab |

**Failures found and fixed (all test or accessibility defects; the contract is unchanged).**
- The follow-up alert had no accessible name although the plan requires one: `aria-labelledby` now points at its sentence (commit `09c0430`, with a unit test).
- Test expectations corrected in `09c0430`: the framework's cleared `XSRF-TOKEN` cookie on the first staff read after a refresh (any staff route sends it, a probe on `/api/staff/orders` showed it) is tolerated and nothing else; row text uses the messages' typographic apostrophes; D's card is on the **On the way** tab; guest password regeneration uses credential version 1; the E2E-52-13 sequence is counted from the command; the empty-list stub carries `X-Request-ID` and CORS headers; the collapsed section is checked before it is opened; the primary action after a confirm is **Mark ready for delivery**; a strict-mode locator is reduced to one element.
- `83177bc`: the E2E-34-14 and E2E-37-14 private-data checks listed the staff paths an Order id may appear in; the customer-messages path was added.

**Not caused by Ticket 52.**
- E2E-32-02 fails in Chrome (not Edge): the account add-to-cart step expects the Increase button to take focus. A copy of the `ca5c69e` (`dev` base) frontend run against the same jar failed in the same way, so it is not a regression from this ticket. It is open for the owner of Ticket 32.
- E2E-45-10 timed out once in Edge inside the long group run (420 s) and passed in Chrome and Edge when run alone.

**Not run.** E2E-52-30 (the demonstration needs `MEDI_WISH_DEMO_DIR`); `npm run verify` and `npm run test:integration` in full (story close); the post-merge sanity set.
