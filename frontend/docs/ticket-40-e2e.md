# Ticket 40 E2E and higher-level tests

Assign a DeliveryPerson and dispatch only reviewed contents. Worktree `worktrees\ticket-40-dispatch`, branch `ticket-40-dispatch`, cut from `dev` at `7bb27b2`. **Status: the frontend browser, API and Node tests were written test-first on 2026-12-09; they fail until the feature exists and have not been run against a server.**

**Authority.** The case content, ids, tags and commands are owned by the ticket's `40-e2e-test-plan.md`; the behavior contract (routes, payloads, error codes, copy in sections 8 and 10.1) by `40-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/40 - Assign a DeliveryPerson and dispatch only reviewed contents/`). On any conflict the implementation plan wins and this page is updated. Backend ITs (IT-40-01…09) live under `backend/` and are documented there.

## Cases and specs

Ticket 71 merged the browser specs. These are the present cases for this ticket; the Ticket 71 coverage map (`71-coverage-map.md`, ticket-drafts folder) says where each earlier case is proved now.

| Case | Spec | Browsers | Tags (all also `@t40`) | Proves |
| --- | --- | --- | --- | --- |
| E2E-40-01 | [`dispatch.spec.ts`](tests/browser/dispatch.spec.ts.md) | Chrome, Edge | `@t40-T5 @t40-T7 @smoke @cross-25-40 @cross-30-40 @cross-33-40 @cross-34-40 @cross-44-40` | staff mark an Order ready with a delivery person, that person picks it up, and Customer, guest and staff see it |
| E2E-40-02 | `dispatch.spec.ts` | Chrome | `@t40-T5 @t40-T6 @regression @cross-37-40` | an unapproved Order cannot be picked up, and new contents need a new approval |
| E2E-40-03 | `dispatch.spec.ts` | Chrome | `@t40-T5 @security @cross-08-40 @cross-03-40 @cross-08-41 @cross-40-41` | only the assignee sees a delivery, and delivery people stay out of the staff pages |
| E2E-40-11 | `dispatch.spec.ts` | Chrome | `@t40-T6 @regression` | the old assignee presses Picked up on a page opened before the reassignment |
| E2E-40-21 | `dispatch.spec.ts` | Chrome, Edge | `@t40-T7 @a11y @compat` | Mark ready, the assignee card and My deliveries by keyboard at 375 px, laid out at 375 and 1280 px |
| E2E-41-15 | [`deliveryOutcome.spec.ts`](tests/browser/deliveryOutcome.spec.ts.md) | Chrome, Edge | `@t41 @t41-T6 @t40-T6 @security` | delivery notes, addresses and mobiles stay on the page that needs them |
| N-40-01 | [`delivery.integration.test.ts`](tests/delivery.integration.test.ts.md) | Vitest `integration` |  | under the harness the gated pickup (the anonymous `401` and Customer `403` are now `RouteAccessIT`) |

Helpers: [`dispatchSupport.ts`](tests/browser/dispatchSupport.ts.md), unit-checked by [`deliveryHelpers.test.ts`](tests/deliveryHelpers.test.ts.md). Edited for Ticket 40 (plan section 11): [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md), [`orderHistorySupport.ts`](tests/browser/orderHistorySupport.ts.md) and their unit tests. `manualReviewSupport.ts`, `guestTrackingSupport.ts` and `guestOrdersSupport.ts` needed no edit: they read the edited lists.

## Isolation rules (plan section 4)

- Every DeliveryPerson is fresh (`deliveryPerson`, username `aa.dp.<12 characters>`), so its delivery list is asserted exactly; staff queues are global and searched by Tracking Number.
- Every `409` refusal is sent at the current version with one cause, and the version is read back unchanged.
- No bare `page.reload()` or `page.goto()`: `settledGoto`, `openDispatchDetail`, `deliveryUi` and `queueUi` wait for the network first, so a navigation never replays a refresh token.
- The picker is checked by inclusion and exclusion, never as the only people listed (one schema serves Chrome and Edge).
- No Tracking Number, id, password, mobile, address or name in a title, assertion message or demo line.

## Running (focused, from `frontend`)

```powershell
npx vitest run --project unit tests/deliveryHelpers.test.ts tests/staffOrdersSupport.test.ts tests/orderHelpers.test.ts tests/guestHelpers.test.ts
npx playwright test --project=chrome --grep "@t40-T5"
npx playwright test --grep "@t40"
npx playwright test --grep "@t37|@t34"
```

The SQL-reader unit rows need `TEST_DB_HOST`/`TEST_DB_PORT` set (`psql` itself is mocked). N-40-01 runs under the harness command in the plan's section 14.

## Sanity (post-merge into `dev`)

Exactly **E2E-40-01** (the `@smoke` case, Chrome and Edge), **N-40-01** (both halves) and **`npm run probe`**; nothing else after the merge.

## Deviations while writing the specs

Recorded 2026-12-09:

- **Pinned copy (binding on T3).** The implementation plan does not word these three strings, so the specs pin them and T3 must use exactly them in `messages/en.json` (also listed in the plan's C15): `staffOrders.caption.READY_FOR_DELIVERY` = "Orders ready for delivery, newest first"; `staffOrders.empty.READY_FOR_DELIVERY` = "No orders ready for delivery."; the change dialog's submit (`dispatch.*`) = "Change" (the page control stays **Change delivery person**).
- **Pickup reload.** Section 8 reloads the current tab after every pickup outcome, `200` included; `pickUpInPage` waits for that list answer, so an implementation that skips it on `200` fails the specs.
- **Picker fetch.** The plan does not say when the delivery-people list is fetched; `markReadyInPage` waits for the option, not for a request (API-40-01 checks the answer's shape and order).
- **Fixture shape.** `readyOrder(staff, order, assignee, { approve? })` takes a placed fixture Order and a DeliveryPerson (it confirms a Placed Order first), not a `kind`.
- **Delivery list order.** The item has no `placedAt` (D14), so the browser cannot check the `placed_at ASC` order; IT-40-03 owns it.
- **Demotion.** Role changes go through the Super Admin (`apiSuperAdmin` + `changeRole`), as the role API requires; the plan says "Admin".
- **U-F4 unit tests.** `SessionProvider.test.ts` and `AccountSummary.test.ts` gain their `delivery` guard and My deliveries cases with the production code (T3/T4); they were not written here.
- **Username cap.** `aa.dp.` usernames sort first in the 200-person picker, newest first: a full run makes more than 200 of them in its one schema, so a new person must sort before the earlier ones.
- **E2E-34-05.** Its "later-ticket control" check leaves out **Mark ready for delivery** and **Change delivery person** (owned by E2E-40-01/04).

## Verification

Record each run with revision, date, commands and counts per file and browser; keep environment blocks separate from failures.

**Test-first authoring check, 2026-12-09, `7bb27b2` plus uncommitted test files.** No browser spec and no N-40-01 has run against a server (they must fail until the feature exists); no server was started.

| Command (from `frontend`) | Result |
| --- | --- |
| `npx tsc --noEmit` | clean |
| `npm run lint` | clean |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55432 npx vitest run --project unit tests/dispatchSupport.test.ts tests/staffOrdersSupport.test.ts tests/orderHistorySupport.test.ts tests/manualReviewSupport.test.ts tests/guestOrdersSupport.test.ts tests/guestTrackingSupport.test.ts` | 6 files, 127 passed (15, 38, 20, 18, 15, 21) |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55432 npx vitest run --project unit` | 106 files, 2677 passed |

**Branch verification, 2026-12-10** (test cluster 55433, ports 18115/3115, no port switch).

| Revision and command (from `frontend`) | Result |
| --- | --- |
| `1cbd671`: `npx playwright test` on the five dispatch specs (Chrome, Edge) | 17 passed, 8 failed, 3 skipped: E2E-40-01, 12, 13 and 21 failed on both browsers because the `dispatchUi` card locator filtered with a `main`-rooted heading; fixed in `d1887f6` (the card is the region named by its heading) |
| `1cbd671`: the 34 earlier specs that import `orderHistorySupport` or `staffOrdersSupport` (Chrome) | 109 passed |
| `1cbd671`: N-40-01 through the `testApi.ts` harness | 2 passed |
| `d1887f6`: the five dispatch specs (Chrome, Edge) | 25 passed, 3 skipped (API-40-01 to 03 are Chrome only) |
| `1578b4d` (after merging `dev` at `e541af8`): `npx tsc --noEmit`, `npm run lint`, `vitest --project unit` | clean, clean, 110 files / 2799 passed |
| `1578b4d`: the five dispatch specs (Chrome, Edge) | 25 passed, 3 skipped |
| `1578b4d`: N-40-01 and `npm run probe` through the harness | 2 passed; `{"liveness":"up","readiness":"up"}` |
| In-app browser walk-through at `d1887f6` (synthetic data, test API and `next start` on 3115) | Staff Ready tab lists Ready Orders newest first; Mark ready dialog offers only the two DeliveryPeople (not the Moderator), "Order is ready for delivery.", the card names the assignee, History "Ready for delivery … (to the assignee)"; the change dialog leaves out the current assignee and Escape returns focus. The DeliveryPerson lands on `/account` with **My deliveries**; cards show contact, address, closed products and **Cash to collect**; the unapproved Order shows only "Not ready for pickup yet. Check with the store." with no button; pickup says "Picked up." with focus on the heading; On the way has no buttons; no horizontal overflow at 375 px. The Customer sees "Out for delivery", no My deliveries link, and `/delivery` redirects to `/account` |

**Post-merge sanity on `dev`, 2026-12-10, `65b3df6`** (merge of `45b9dfd`; jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package`; test cluster 55433, ports 18115/3115).

| Command (from `frontend`) | Result |
| --- | --- |
| `npx playwright test tests/browser/dispatchSmoke.spec.ts` (E2E-40-20, Chrome and Edge) | 2 passed |
| N-40-01 through the `testApi.ts` harness: the Node test (now `tests/delivery.integration.test.ts`), then `npm run probe` | 2 passed; `{"liveness":"up","readiness":"up"}` |
