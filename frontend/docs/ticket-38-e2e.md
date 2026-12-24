# Ticket 38 E2E and higher-level tests

Cancel an eligible Order under the current Admin cutoff. Worktree `worktrees\ticket-38-cancel-policy`, branch `ticket-38-cancel-policy`.

**Authority.** Case content, ids, tags and commands are owned by the ticket's `38-e2e-test-plan.md`; the behavior contract (routes, payloads, §5 matrix, §10 copy) by `38-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/38 - Cancel an eligible Order under the current Admin cutoff/`). On any conflict the implementation plan wins and this page is updated. Backend ITs live under `backend/` and are recorded in the [backend index](../../backend/docs/index.md).

## Cases and specs

Ticket 71 merged the browser specs. These are the present cases for this ticket; the Ticket 71 coverage map (`71-coverage-map.md`, ticket-drafts folder) says where each earlier case is proved now.

| Case | Spec | Browsers | Tags (all also `@t38`) | Proves |
| --- | --- | --- | --- | --- |
| E2E-38-01 | [`cancellation.spec.ts`](tests/browser/cancellation.spec.ts.md) | Chrome, Edge | `@t38-T5 @t38-T7 @smoke @regression @cross-25-38 @cross-33-38 @cross-34-38` | a Customer cancels an Order once and it stays cancelled |
| E2E-38-02 | `cancellation.spec.ts` | Chrome, Edge | `@t38-T5 @t34 @t34-T6 @regression @cross-30-38 @cross-40-38 @cross-44-38 @cross-30-34` | a guest sees Confirmed without a staff name, cancels, and is sent to support once Ready |
| E2E-38-03 | `cancellation.spec.ts` | Chrome, Edge | `@t38-T5 @t38-T6 @regression @cross-32-38 @cross-33-38 @cross-40-38 @cross-41-38` | an Admin changes the cutoff and open Orders follow at once without being changed |
| E2E-38-04 | `cancellation.spec.ts` | Chrome, Edge | `@t38-T5 @t38-T6 @security @cross-26-38 @cross-34-38 @cross-40-38` | staff cancel a Ready Order with a reason that only staff can read |
| E2E-38-05 | `cancellation.spec.ts` | Chrome | `@t38-T5 @regression` | a Customer cancels on a page opened before the Order passed the cutoff |
| E2E-38-21 | `cancellation.spec.ts` | Chrome, Edge | `@t38-T7 @a11y @compat` | customer, guest and staff cancel and the cutoff card by keyboard, laid out at 375 and 1280 px |
| N-38-01 | [`cancellation.integration.test.ts`](tests/cancellation.integration.test.ts.md) | Vitest `integration` |  | the owner-only cancel and the cutoff change; the anonymous `401` is now `RouteAccessIT`, the Customer `403` is `refusals.integration.test.ts` |

Helpers: [`cancellationSupport.ts`](tests/browser/cancellationSupport.ts.md), unit-checked by [`orderHelpers.test.ts`](tests/orderHelpers.test.ts.md). Edited for Ticket 38: [`orderHistorySupport.ts`](tests/browser/orderHistorySupport.ts.md) (`cancellation` key), [`guestTrackingSupport.ts`](tests/browser/guestTrackingSupport.ts.md), [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md) (`byCustomer` and the cancel note), their unit tests, and E2E-32-04 in [`guestOrderAccess.spec.ts`](tests/browser/guestOrderAccess.spec.ts.md) (two settings cards, cutoff first).

## Isolation

The cutoff is global: every test that changes it runs inside `withCutoff`, which asserts the default first and restores it in `finally` (Playwright runs with one worker). Audit checks are deltas or compare with `cutoffAudit()`. Staff queues are global, so Orders are named by Tracking Number. Copy is read from `messages/en.json`; the support line is matched by its key's text, never by a phone number.

## Deviations from the plan

- The staff copy namespace is `staffOrders.cancelOrder.*`, not `staffOrders.cancel.*`: `staffOrders.cancel` is already the string "Cancel" used by existing dialogs. Implementation plan C20 now lists the leaf keys of the cancel copy as the T3 contract.
- The reason's `aria-describedby` names a visible element with `staffOrders.cancelOrder.reasonInvalid.required` (the `noteProblem('')` message), so the `{count}/500` counter alone cannot satisfy it (E2E-38-04); E2E-38-21 checks `aria-invalid` and a non-empty description.
- A DeliveryPerson's refusal on a staff Order URL is the existing redirect to `/account` (`useSessionRedirect('staff')`), covered by `staffOrders.spec.ts` E2E-34-11.
- A deleted Admin's Change history cell shows the existing `staffOrders.formerStaff` copy.

## Verification

Written test-first on 2026-12-13. `npx tsc --noEmit` and `npx eslint tests --max-warnings 0` are clean. The edited support unit tests pass (with `TEST_DB_HOST`/`TEST_DB_PORT`); `cancellationSupport.test.ts` fails its copy-key case until the implementation adds the `en.json` keys. No Playwright or Node integration run yet: the specs fail at their first positive control until the feature lands.

### Run 2026-12-13 (revision `86ec44fb` plus the uncommitted fixes below; jar built 12:54 at that revision)

Native Windows, Node 24.21.0, `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433`, ports 18115/3115 (no shift). The Playwright web server used a `npx next build --webpack` build (Turbopack panics on the worktree's `node_modules` symlink) with a temporary `npm run start`-only `webServer.command`, reverted afterwards.

- `npx vitest run --project unit`: 119 files, 3234 tests pass. `npx tsc --noEmit` and `npm run lint` clean.
- N-38-01 under `startTestApi` (`vitest --project integration tests/cancellation.integration.test.ts -t N-38-01 && npm run probe`): 2 pass; probe `{"liveness":"up","readiness":"up"}`.
- `npx playwright test --grep "@t38|@t30|@t32|@t33|@t34|@t37|@t40|@t41|@t52|@cross-\d+-38|@cross-38-\d+"` (chrome and msedge, 298 tests): 251 passed, 37 skipped (Chrome-only API specs on Edge, demos without `MEDI_WISH_DEMO_DIR`), 10 failed (5 cases × 2 browsers, fixed below); the fixed cases then passed on both browsers (12 passed). E2E-32-02 passed on Chrome in this run (the known dev failure did not reproduce).

Fixes:

- **Product, `src/orders/CancelOrder.tsx`:** Close (X), **Keep order** and Escape focused **Cancel order** while the modal was still open, so the inert page dropped the focus (E2E-38-21 on both browsers). Focus now moves after the dialog unmounts and closes (button, or the heading after a cancel).
- **Ticket 38 specs:** E2E-38-21 read the accent colour on a blank page (now after sign-in) and gained the X-button keyboard step; `cancelUi.close`; `guestSession` expects the lookup's `204`; `cutoffUi.defaultChipOf` used a page-rooted `has` locator; E2E-38-15 regenerated with the Order version instead of the guest credential version.
- **Cross-story specs changed by accepted Ticket 38 behaviour:** E2E-33-03 and E2E-30-02 now expect **Cancel order** on a Placed Order; E2E-34-05 leaves the staff **Cancel order** out of its later-ticket controls; E2E-34-16 expects the replay's stored `CONFIRMED` status (D18; `expectPlacementBody` gained `orderStatus`); E2E-32-21 at 1280 px: the cutoff card now comes first (§10.1), so the guest card's **Save** sits below the 800 px first view, and the check is that **Save cutoff** is in the first view and the guest checkbox and **Save** fit in one view (owner to confirm).

### In-app browser walk-through, 2026-12-13, `0610f25e` (jar built 12:54, current for the backend)

Synthetic data seeded by a temporary harness spec (deleted afterwards) on a run-owned role and schema of cluster 55433; API on 18115 and `next start` (webpack build) on 3115 behind a temporary start-only `webServer.command`, reverted. The first session hit the harness's 4-hour limit during a pause; its teardown ran, and steps 4–6 were finished on a fresh seed. Everything passed; no fix was needed.

- **Customer:** Placed Order → **Cancel order** dialog; **Keep order**, Close (X) and Escape each close it with focus back on **Cancel order**; confirming shows "Order cancelled." (`role="status"`), chip Cancelled, focus on the `h1`, and the state survives reload. A Ready Order shows "To cancel now, contact Medi Wish support." with no button.
- **Guest:** `/track` with Tracking Number and password; a Confirmed Order cancels with "Order cancelled." and stays Cancelled on reload; a Ready Order shows the support line and no **Cancel order**.
- **Admin cutoff:** the card shows the title, **Current** chip, the three choices side by side (stacked at 375 px), **Save cutoff** disabled until a change, "Cutoff saved."; Change history starts "No changes yet." and adds a row with old, new and Admin per save. With the cutoff at Confirmed, a Confirmed Order shows the support line on reload; an already-open page's **Cancel order** is refused with "This order changed. Check it and try again." and the support line replaces the button. Restored to Ready for delivery in the UI.
- **Staff:** an empty reason shows "Enter a reason." (`aria-invalid`, focus kept); with a reason → "Order cancelled.", History "Cancelled · … · <admin> — “<reason>”"; a customer-cancelled Order reads "Cancelled by the customer"; a cancelled flagged Order has no "Review pending" and no review controls.
- **Affected areas:** the staff Placed, Confirmed and Ready tabs leave out cancelled Orders, and All lists them as Cancelled; the DeliveryPerson's **Ready to pick up** no longer lists the cancelled Order; Customer messages list "Order cancelled" SMS and Email as Sent; the Ticket 32 guest email card saves ("Setting saved.") and was set back.
- **375 px:** customer order page, dialog and settings have no horizontal overflow; **Cancel order** is 44 px tall. Console: only the expected pre-sign-in 401s. Run role, schema and directories dropped by the harness teardown (0 `mw_browser_%` roles left).

### Merge of `dev` (`e95a0243`, Tickets 42 and 52) into `e511f497`, 2026-12-13 (uncommitted merge tree)

`MEDI_WISH_TEST_PORT_SHIFT=20` (3115/18115 held by another worktree), `TEST_DB_PORT=55433`, the temporary `npx next build --webpack` web server (reverted), jar rebuilt from the merge tree. `npx playwright test --grep "@t38|@t42|@t34" --project chrome --project msedge`: 104 run, 90 passed, 13 skipped (demos and the API-only specs on msedge), 1 failed: E2E-42-15 on Chrome, a false positive where the amount 43.56 matched an API log timestamp `13:46:43.563Z`. With the log checked without `@timestamp` fields, E2E-42-15 passed 6 of 6 (`--repeat-each 3`, both browsers).

### Post-merge sanity on `dev`, 2026-12-13, `aca36a11` (merge of Ticket 38)

Main checkout, jar rebuilt (`.\mvnw.cmd -o -q -DskipTests package` in `backend\`, exit 0), cluster 55433 with `TEST_DB_HOST=127.0.0.1`, `PSQL` set, and `MEDI_WISH_TEST_PORT_SHIFT=40` (API 18155, site 3155) because 3115/18115 were held by another worktree. The stock `webServer.command` (`npm run build && npm run start`) worked with no config change. The harness created and dropped its own `mw_browser_*` role and schema per run.

| Command (from `frontend`) | Result |
| --- | --- |
| `npx playwright test tests/browser/cancellationSmoke.spec.ts --project=chrome --project=msedge` (E2E-38-20) | 2 passed (Chrome, Edge) |
| N-38-01 under the `startTestApi` harness: `npx vitest run --project integration tests/cancellation.integration.test.ts -t N-38-01 && npm run probe` | 2 passed; probe `{"liveness":"up","readiness":"up"}` |

Only the sanity set ran after the merge, as the plan requires. No failures, no reruns.
