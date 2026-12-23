# Ticket 37 E2E and higher-level test plan

Approve or reject flagged Orders before dispatch. Worktree `worktrees\ticket-37-manual-review`, cut from `dev` at `e17b0fc` (Tickets 01–26, 30, 32–34, 44, 45 and 62 delivered; Ticket 27 reverted; release 1 is COD only; Tickets 35, 38, 39 and 40 not built). **Status: plan drafted 2026-12-09; aligned with `37-implementation-plan.md` and the owner decisions of 2026-12-09. The specs, `manualReviewSupport.ts`, the Ticket 34/33/30 helper updates, their unit tests and N-37-01 were written test-first on 2026-12-09 (see Deviations); the browser specs and N-37-01 fail until the feature exists and have not been run against a server.**

**Behavior authority.** `37-implementation-plan.md` (same folder) owns the behavior contract (routes, payloads, error codes, states, copy; its sections 4–7) and the acceptance case ids C1–C19 (its 8.1), which every case below cites. On any conflict the implementation plan wins and this page is updated. **Test authority:** this plan owns the higher-level case content, case ids and the IT class names in section 7, which the implementation plan adopted (its 8.3).

**Policy.** Owner decisions OQ1–OQ8 (2026-12-09) are in the implementation plan's section 13; no case here is gated. The capabilities this plan needs (P1–P5, section 18) are answered in the implementation plan's 8.4.

Sources: story `37-manual-review.md` (AC1–AC6, U1, I1, R1, required tests, cumulative checkpoint), sub-tickets 37.T1–T8, `TESTING.md` (invariants 5, 6, 7), `WORKFLOW.md`, `spec.md` (stories 15, 16; "Manual Order Review is distinct from fulfillment state"; release-1 amendment), `plan1/product.md` FR-APPR-01..06, `DECISIONS.md` (Q4, "Manual review", "Release 1 is cash on delivery only"), ADR 0029 (recorded manual review before dispatch), `ORDER-LIFECYCLE.md` ("Manual review gate": states not-required, pending, approved, rejected), `ACCEPTANCE-CASES.md` ("Flagged order lacks approval for its current accepted contents", "A flagged medicine's quantity is materially revised"), designs `staff-orders.html` (Review column and tab), `staff-order-detail.html` (Manual review panel, "Approve contents vN", "Reject order", "Previous reviews"), the worktree's `StaffOrderViews` (review derived from `order_lines.require_validation`), format models `26-e2e-test-plan.md`, `35-e2e-test-plan.md` and `frontend/docs/ticket-34-e2e.md`.

## 1. What this plan proves and where

Verification surface: **Browser and API** (AC5).

| Layer | Runner | Proves | Cases |
| --- | --- | --- | --- |
| Backend JUnit IT (`*IT`, failsafe) | In-process app (`DiscountTestApi`/`TestApplication`), real PostgreSQL 18 on 55433, real Liquibase, per-run `mw_it_*` schema, `ControlledNotificationProviders`, `NotificationWorker.runOnce(now)` | I1 approve/reject through the staff API, approved revision identity, dispatch gate when review is missing/stale/rejected; R1; races and version conflicts; rollback; restart; migration; statement counts; log hygiene | IT-37-01..IT-37-09 |
| Playwright API specs (`chrome` only) | Packaged jar via `testApi.ts`, `capture` provider, worker on; separate `APIRequestContext`s per actor | Exact success/error shapes and field projections on the built artifact | API-37-01..API-37-03 |
| Playwright browser specs (Chrome and Edge) | `next start` on 3115 + jar on 18115 | Real browser-to-backend journeys, reload persistence, one important failure, permission/privacy, recovery UI, accessibility | E2E-37-01..E2E-37-30 |
| Node integration (Vitest `integration`) | Fetch against the jar started by `testApi.ts` | Sanity failure path (validation and permission) plus, under the harness, a minimal happy API path | N-37-01 |
| Health probe | `npm run probe` | Liveness/readiness of the integrated build (sanity guard) | — |

Each behavior has one owner: backend ITs own races, rollback injection, restart, the dispatch-gate query and statement counts (only the in-process app can inject them deterministically); Playwright owns what a real user sees and the packaged-artifact contract. **No provider contract test exists**: no money moves (release 1 is COD; AC3's refund-review part is N/A by owner decision 2026-12-09) and the SMS/email adapters stay Ticket 26's `capture`/controlled adapters. **No dispatch route exists** (Ticket 40 not built): "no dispatch eligibility" is proven through `ReviewState.permitsDispatch()` (implementation D15, P1), never by inventing a dispatch command.

## 2. Contract under test (pointer)

The implementation plan's sections 4–7 are authoritative. The cases rely on these facts from it:

- **Derivation (C2).** Review is required when a line of the Order's placement snapshot has `order_lines.require_validation`; else `NOT_REQUIRED`. States `NOT_REQUIRED`, `PENDING`, `APPROVED`, `REJECTED`, derived from `order_reviews` rows and `orders.contents_revision` (D2, D3); no flag, catalog value or system actor produces `APPROVED`. A later catalog flag change, either direction, does not affect a placed Order (owner OQ7).
- **Queue (C1).** `GET /api/staff/orders?review=PENDING&page=` (Review tab between Placed and Confirmed): flagged, `PLACED`/`CONFIRMED`, not approved for the current revision, not rejected; oldest first (`placed_at, id`), 20 per page; `review` with `status`, repeated or other values → `400 INVALID_REQUEST` (D12).
- **Approve (C3).** `POST /api/staff/orders/{orderId}/approve`, body exactly `{"version": n}` (no note, owner OQ5). Allowed only while review is `PENDING` and status `PLACED` or `CONFIRMED` (D5). Bumps `orders.version`; writes one `order_reviews` `APPROVED` row (`contents_revision`, `order_version`, actor, `occurred_at`, `request_id`, `reason` null); status unchanged; writes no outbox row (owner OQ6). Confirm is not gated by review and does not change `contents_revision`, so an approval survives it (D14).
- **Reject (C6, C7).** `POST /api/staff/orders/{orderId}/reject`, body exactly `{"version": n, "reason": "…"}`; reason 1–500 UTF-16 code units after strip (D10; an emoji counts 2, a Bangla letter 1), whitespace-only invalid, no control character but line feed (D10); the client strips exactly Java `strip()`'s whitespace set, so a leading or trailing U+00A0/U+202F is kept and counted the same by client and server. Status → `CANCELLED`, review `REJECTED`, one `REJECTED` row with the stripped reason, one `order_status_changes` row `{PLACED|CONFIRMED} → CANCELLED`, one `ORDER_REJECTED` outbox row for every Order, one transaction; no money row.
- **Notice (C10).** `ORDER_REJECTED` uses the `ORDER_PLACED` recipient rule (owner OQ1): SMS to the delivery mobile always; email to the account email when present; guests SMS only. Texts (owner OQ3), `{0}` Tracking Number, `{1}` reason verbatim: SMS and email body "Medi Wish: your order {0} was not approved and has been cancelled. Reason: {1}"; email subject "Your Medi Wish order {0} was not approved".
- **Customer views (C14).** Account history/detail and guest tracking show "Cancelled" only; no reason or "not approved" text; key sets unchanged (owner OQ4).
- **Dispatch gate (C5).** `ReviewState.permitsDispatch()` is true only for `NOT_REQUIRED` and `APPROVED` (approval of the current `contents_revision`). An approval cannot be withdrawn (owner OQ7).
- **Exclusions (C15).** No customer upload route or control, no automatic approval, no per-line decision.
- **Errors (D20, §4.5).** Bounded envelope `{code,message,requestId}`, `X-Request-ID`, `Cache-Control: no-store`. `400 INVALID_REQUEST`, `401 AUTHENTICATION_REQUIRED`, `403 ACCESS_DENIED`, `404 NOT_FOUND` (unknown or malformed id), `415 INVALID_REQUEST`, and `409 STALE_UPDATE` for every refused command: stale version, lost race, replay, review not `PENDING` (including `NOT_REQUIRED`, `APPROVED`, `REJECTED`), status not `PLACED`/`CONFIRMED`.

Names used below. Detail keys: `review`, `reviews` (entries `decision`, `contentsRevision`, `at`, `actor`, `reason`; oldest first), status `CANCELLED`; there is no top-level revision key, so revision checks read `reviews[].contentsRevision` and SQL `orders.contents_revision`. Staff copy: chips "Review pending", "Approved", "Rejected", "Cancelled" (no review chip for not-required; the queue column says "Not needed"); card "Manual review" (shown only while review is `PENDING` and status `PLACED`/`CONFIRMED`, D18; a cancelled Order with a pending review shows none); buttons **Approve**, **Reject order**; dialogs "Approve this order?" (**Approve**, **Keep reviewing**) and "Reject this order?" (field "Reason (sent to the customer as written)", counter /500, **Reject order**, **Keep order**); live regions "Order approved.", "Order rejected and cancelled."; alerts `staffOrders.stale`, `manualReview.wentThrough`; History disclosure lines "Approved · time · user", "Rejected · time · user" + reason, "Cancelled · time · user"; on equal timestamps the review entry precedes the status entry ("Rejected" before "Cancelled", implementation §7.2). Review tab caption "Orders waiting for review, oldest first" and empty text "No orders waiting for review." (new `en.json` keys `staffOrders.caption.REVIEW`, `staffOrders.empty.REVIEW`). Customer copy "Cancelled".

## 3. Environment

As Tickets 26, 34 and 35: native Windows, `. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"`, PostgreSQL 18 UTF-8 test cluster **55433** (`medi_wish_test`), throwaway `TEST_DB_*` role with a random suffix (CONNECT, CREATE only), dropped afterwards.

- **Ports.** Test API **18115**, site **3115** (outage sites 3116–3118). If either is busy, do not wait and never stop the other process: `$env:MEDI_WISH_TEST_PORT_SHIFT='100'` for that run only, unset afterwards and before unit runs (`storefrontSupport.test.ts` expects 3115). Nothing is edited, so nothing needs reverting before a commit.
- Access tokens live 10 s (`accessTokenLifetimeMs`): every staff case crosses a refresh and every poll signs in again inside its loop.
- Never run `npm run verify` and Playwright together; never run Maven while a jar API runs; rebuild the jar with `package` (not the IT run's thin jar) before browser runs. An API started by hand needs `APP_CHECKOUT_DELIVERY_FEE='17.25'` and the three `APP_NOTIFICATIONS_*` settings.
- No real SMS/email, no payment provider, no credential. Synthetic data only.

## 4. Test data, flagged-Order fixtures and isolation

- Products, Customers, recipients and staff are created per test (`activeProduct`, `medicineDraft`, `registerThroughApi`, `grantRole`, `placeAccountOrderThroughApi`, `placeGuestOrderThroughApi`, `placeGuestOrderInBrowser`). Staff sign in with the password only (Ticket 62).
- **Flagged Product** F = `activeProduct(admin, medicineDraft(cat, { requireValidation: true }), price)`; plain Product P = the same with `false`. Fixture Orders: **flagged** (F only), **mixed** (F + P), **plain** (P only). Every flagged fixture asserts `order_lines.require_validation` is true for F's line and the staff detail reads `PENDING` before the case proceeds (positive control).
- **Content-revision seed (P2).** Ticket 39 (revisions) is not built, so a material change cannot happen through the product. Stale-approval cases use the test-only SQL helper `setContentsRevision(tracking, n)` = `UPDATE orders SET contents_revision = n, version = version + 1` (as Ticket 30's `bumpCredentialVersion`; implementation C5 stand-in). It changes no line; the new revision is asserted through the staff detail (`review` back to `PENDING`) and SQL.
- **Global queues.** One schema serves the serial Playwright run (`workers: 1`), so earlier tests' Orders are in the queues. No case asserts absolute counts or row positions; each finds its own Order by Tracking Number through the API first (`findInQueue` from `staffOrdersSupport.ts`, extended with the review filter).
- **Database checks scope by Tracking Number:** `reviewRows(tracking)` (`order_reviews`: `decision`, `contents_revision`, `order_version`, actor username, `occurred_at`, reason length only), `orderSnapshot` (Ticket 33, includes `status`; `acceptedSnapshot` drops it), `statusEvents`, `orderVersion`, `orderEventCounts` (Ticket 34; outbox event types per Order), `notificationRowCounts`. `tableFingerprints` already excludes `notification_deliveries`.
- **Money fingerprint (R1, invariant 5).** `moneyFingerprint(tracking)` = `acceptedSnapshot` (lines, prices, totals, delivery fee), payment projection (`COD`/`NOT_COLLECTED`) and the row counts of every money-bearing table present in the schema (none for collections/refunds until Tickets 35/42; the helper lists tables whose name matches `refund|collection|payment` and asserts the list, so a later table is noticed). Every review case compares it before and after.
- **Positive control rule** (as Ticket 34): every refusal is paired in the same test with an accepted command or read that only passes once the feature exists.

## 5. Fixtures and helpers

**Reused, not copied:** `support.ts` (`registerThroughApi`, `signIn`, `signInStaff`, `signedInModerator`, `signedInAdmin`, `signedInSuperAdmin`); `catalogSupport.ts` (`staffContext`, `activeProduct`, `medicineDraft`, `createCategory`, `updateProduct`, `catalogBody`, `tabTo`, `expectApiError`); `apiSession.ts` (`ApiSession`, `apiCustomer`, `apiStaff`, `apiSuperAdmin`, `changeRole`, `expectError`, `expectRevoked`); `testApi.ts` (`grantRole`, `removeRole`, `tableFingerprints`, `rolledBackSql`, `apiLogPath`, `psql`, `checkedTarget`, `accessTokenLifetimeMs`, `illustrativeDeliveryFee`); `checkoutSupport.ts` (`placeAccountOrderThroughApi`, `placeGuestOrderThroughApi`, `orderIdOf`, `storedOrders`, `secretForms`, `tablesContaining`, `trackingNumberPattern`); `orderHistorySupport.ts` (`orderSnapshot`, `historyApi`, `detailUi`, `expectSameNotFound`, `forbiddenOrderKeys`, `holdsAny`); `guestTrackingSupport.ts` (`trackingApi`, `trackOrder`, `trackingUi`, `expectTrackedView`, `placeGuestOrderInBrowser`); `staffOrdersSupport.ts` (`staffOrdersApi`, `findInQueue`, `queueUi` (with its `showRow` method), `staffDetailUi`, `openStaffDetail`, `confirmInPage`, `acceptedSnapshot`, `expectStaffError`, `expectStaleAnswer`, `statusEvents`, `orderVersion`, `orderEventCounts`, `newCaptures`, `captureNames`, `signInFor`); `notificationStatus.ts` (`awaitDeliveryState` with event filter, `capturedMessages`, `notificationRowCounts`); `guestOrdersSupport.ts` (`guestOrdersApi`, `expectGuestPage`); `accountRecoverySupport.ts` (`holdNext`, `loseFirstResponse`, `recordPage`, `storedText`); `profileSupport.ts` (`urlScanText`, `encodedForms`, `accentColour`); `cartSupport.ts` (`expectTargets`, `horizontalOverflow`); `storefrontSupport.ts` (`completeLogLines`, `hasStatusLog`).

**New `frontend/tests/browser/manualReviewSupport.ts`**, unit-tested by `frontend/tests/manualReviewSupport.test.ts` (outside Playwright's `testDir`):
- Contract constants: `reviewRoutes` (`/api/staff/orders/{orderId}/approve`, `…/reject`, queue `?review=PENDING`), review states, the staff and customer copy of section 2, exact key set of a `reviews` entry (`decision`, `contentsRevision`, `at`, `actor`, `reason`), the `forbiddenReviewKeys` for customer/guest projections (`review`, `reviews`, `reason`, `actor`, plus Ticket 33's `forbiddenOrderKeys` and Ticket 34's `forbiddenStaffOrderKeys`; the latter drops `genericName`, which customers must not get) and `forbiddenReviewText` (the reason, "not approved").
- `expectReviewBlock(body, expected)` (`review`, `reviews` order oldest→newest, `contentsRevision`, `Z` instants), `expectRejectedOrder(body)` (status `CANCELLED`, review `REJECTED`, lines and totals unchanged).
- `reviewApi(session)` (`approve(orderId, version)`, `reject(orderId, version, reason)`, `queue(page)`, `raw(method, path, body?, headers?)`).
- `flaggedOrder(...)`, `mixedOrder(...)`, `plainOrder(...)` builders over the checkout helpers; SQL readers by Tracking Number `reviewRows`, `moneyFingerprint`, `setContentsRevision`. Unit rows cover their SQL text and parsing (`psql` mocked; `TEST_DB_HOST`/`TEST_DB_PORT` set).
- Page object `reviewUi(page)` (Manual review card, chips, **Approve**, **Reject order**, the two dialogs, reason field and its /500 counter, live regions, `staffOrders.stale`, `manualReview.wentThrough` and failure alerts, **Try again**, History disclosure lines) (the **Review** tab is added to `queueUi` in `staffOrdersSupport.ts`, section 13); request matchers `isApproveRequest`, `isRejectRequest`, `isReviewQueueRequest` for `holdNext`/`loseFirstResponse`.

**Backend** (`src/test/java/bd/mediwish/catalog/`, beside package-private `CheckoutApi`, as `StaffOrderIT`): `ManualReviewTestApi` (place flagged/mixed/plain Orders, approve/reject as an actor, `dispatchEligible(orderId)` = `ReviewState.valueOf(detail.review).permitsDispatch()` (P1; compiles from `bd.mediwish.catalog` because `ReviewState` is a `public` enum with a `public permitsDispatch()`, while `of(...)` stays package-private, D15), `setContentsRevision`, `reviewRows`, `moneyFingerprint`), `ManualReviewTestApiTest` for its pure parts. Event-type lists `NotificationTestApi` (:129) and `GuestPasswordEmailRegressionIT.settle()` (:127–130) gain `ORDER_REJECTED` (V6). Reuses `NotificationTestApi` (`withFailingTrigger(table)`, `secondProcess(overrides)`, `process(base, overrides, …)`), `ControlledNotificationProviders`, `CatalogTestApi` (flag edits), `DiscountTestApi.restart(TODAY)` (restores the discount calendar), `health.DisconnectableTcpProxy`, `OutputCaptureExtension`. Lock observation: `ConcurrentDiscountIT`'s private `awaitBlocked` becomes a package-private `awaitBlocked(TestDatabase, blockerPid, n)` (7 s deadline; failure message generalised from "discount requests" to "requests"), used by IT-37-03g and IT-37-06a (`ConcurrentCatalogIT.awaitBlocked` takes a `CatalogTestApi`, which `DiscountTestApi` does not expose).

## 6. Tags and selection

- **Playwright:** every test `@t37` plus exactly one task tag (`@t37-T5`, `@t37-T6`, `@t37-T7`, `@t37-T8`); `@smoke` on E2E-37-20; `@regression` on stale approval (E2E-37-16) (R1's tagged regression suite is IT-37-04); `@security`, `@recovery`, `@outage`, `@a11y`, `@compat` where listed. Cross-story: `@cross-03-37` (sessions), `@cross-08-37` (roles), `@cross-14-37` (catalog edits: `requireValidation`), `@cross-25-37` (checkout Orders, line snapshot, immutable totals), `@cross-26-37` (notifications), `@cross-30-37` (guest tracking), `@cross-33-37` (account history), `@cross-34-37` (staff Orders and Confirm), `@cross-44-37` (staff guest-order search).
- **JUnit:** `@Tag("integration")` plus one of `contract`, `concurrency`, `regression`, `security`, `recovery`, `migration`, `performance` (IT-37-02 adds `regression`: R1 plus stale approval, section 15); cross-story ids in the display name. `-Dgroups=regression` selects IT-37-02 and IT-37-04.
- **Vitest:** test names start with the case id (`N-37-01 …`), selected with `-t`.

## 7. Backend integration cases (real PostgreSQL)

| Case | Class (`bd.mediwish.catalog` unless noted) |
| --- | --- |
| IT-37-01 | `ManualReviewIT` |
| IT-37-02 | `ManualReviewDispatchGateIT` (I1) |
| IT-37-03 | `ManualReviewConcurrencyIT` |
| IT-37-04 | `ManualReviewRegressionIT` (R1) |
| IT-37-05 | `ManualReviewSecurityIT` |
| IT-37-06 | `ManualReviewRecoveryIT` |
| IT-37-07 | `ManualReviewNotificationIT` |
| IT-37-08 | `OrderMigrationIT` (`bd.mediwish.order`) and `ChangelogMigrationIT` |
| IT-37-09 | `ManualReviewPerformanceIT` |

Setup for all (except IT-37-08, which needs only a database, since `DiscountTestApi` is package-private in `bd.mediwish.catalog`): `DiscountTestApi.start(3, ControlledNotificationProviders.class)` per class (`@TestInstance(PER_CLASS)`); `ManualReviewConcurrencyIT` and `ManualReviewRecoveryIT` use `start(15, …)` (JDBC read timeout beyond the 7 s lock-observation deadline, as `ConcurrentDiscountIT`). As `StaffOrderIT`: `@BeforeEach` `ControlledNotificationProviders.reset()` and `@AfterEach` `notifications.drain()`. Worker off unless the row says otherwise; each row places and decides its own Orders and asserts only those (Ticket 26 isolation rule; JUnit method order is not fixed, so no row depends on another). **Notification rows** (IT-37-06c/d, IT-37-07): deliver the fixture's `ORDER_PLACED` notices first (`notifications.drain()`), then reject; script any provider step only after that drain (scripts are consumed per channel in call order); assert through `NotificationTestApi.deliveries(db, tracking, "ORDER_REJECTED")` and its dedupe keys.

### IT-37-01 Contract and acceptance: derivation, queue, approve, reject, exclusions
**Cases:** C1–C4, C6, C11, C14, C15 (AC1–AC4). **Tags:** `contract`, `@cross-25-37`, `@cross-33-37`, `@cross-34-37`, `@cross-30-37`.

| Row | Steps | Expected |
| --- | --- | --- |
| a Derivation (C2) | Place flagged A (account), mixed G (guest), plain N. | A, G: `review` `PENDING`, no `order_reviews` row, `reviews: []`; N: `NOT_REQUIRED`. Queue item and detail agree. |
| b Distinct queue (C1) | Place flagged A, mixed G, plain N; place and confirm flagged Q and plain P2 (Ticket 34). Moderator reads `?review=PENDING`; Ticket 34 Placed/Confirmed/All. | A, G and `CONFIRMED` Q listed (found by Tracking Number, paging through the queue as `StaffOrderIT` does) in placement order (oldest first: their (page, index) positions ascend), N and P2 absent; A still listed under `?status=PLACED`; `?review=PENDING&status=PLACED`, `?review=APPROVED`, repeated `review` → `400`; queue item carries no customer profile key. |
| c Approve (C3) | Moderator approves flagged A with `{"version": v}`. | `200` detail: `review` `APPROVED`, `version` v+1, one `reviews` entry (`APPROVED`, `contentsRevision` 1, actor, `reason` null); one `order_reviews` row (`contents_revision` = `orders.contents_revision`, request id); status `PLACED`, `acceptedSnapshot` unchanged; A leaves the Review queue; the All queue item reads `APPROVED`/`PLACED` like the detail; no new outbox row (`orderEventCounts` delta 0, owner OQ6). |
| d Reject (C6) | Admin rejects mixed guest G with a reason padded by spaces. | `200`: `review` `REJECTED`, status `CANCELLED`, `version` v+1; the review row `occurred_at`, the status change `occurred_at` and the outbox `created_at` are equal (D8); one `REJECTED` row holding the stripped reason, actor, `occurred_at`, request id, `contents_revision` = `orders.contents_revision`, `order_version` v+1; one `order_status_changes` row `PLACED → CANCELLED` (actor); exactly one `ORDER_REJECTED` outbox row; accepted lines/totals unchanged; `moneyFingerprint(G)` unchanged. the All queue item reads `REJECTED`/`CANCELLED` like the detail; G's guest `current` read shows status `CANCELLED`. |
| e Customer projections (C14) | Reject K's flagged A2 and guest G2; K reads `GET /api/user/me/orders/{A2}`; the guest reads `current` for G2. | Ticket 33/30 key sets unchanged; status `CANCELLED`; no `forbiddenReviewKeys`, no reason text, no "not approved" (owner OQ4). |
| f Exclusions (C15) | Approve/reject bodies with `lines`, `lineIds`, `lineNumber`, `partial`; approve with `note` (owner OQ5); a multipart POST to the review routes; any customer route accepting a file. | `400 INVALID_REQUEST` / `415`; nothing stored; no handler outside the existing catalog image/import routes consumes `multipart/*` (`RequestMappingHandlerMapping`; the full route inventory is V3, now `RouteAccessIT`). |
| g Refused (C4) | Approve or reject plain N. Approve flagged A, then replay that approve with v; reject A, then approve A, each with A's current (post-approval) version (no withdrawal, owner OQ7). | `409 STALE_UPDATE` each; N has no review row; A stays `APPROVED`/`PLACED`, version unchanged, one review row, no `ORDER_REJECTED` row. |
| h Confirm interplay (C11) | Approve flagged A, then confirm it (Ticket 34); confirm flagged B, then approve B with its post-confirm version; reject flagged D, then confirm D. | A stays `APPROVED` (`contents_revision` unchanged); B approval `200` while `CONFIRMED`; confirming D → `409 STALE_UPDATE`, D stays `CANCELLED`. |
| i Reject confirmed (C6) | Confirm flagged C; reject C with its post-confirm version. | `200`; one `order_status_changes` row `CONFIRMED → CANCELLED`; one `ORDER_REJECTED` outbox row; K's account detail of C reads `CANCELLED`. |

### IT-37-02 I1: approved revision identity and the dispatch gate
**Cases:** C2, C4, C5 (AC1, AC2). **Tags:** `contract`, `regression`, `@cross-34-37`. Gate read through `dispatchEligible(orderId)` (P1).

| Row | Setup | Expected `dispatchEligible` and state |
| --- | --- | --- |
| a Missing | Flagged A, placed and confirmed, never reviewed. | false; `review` `PENDING`. |
| b Approved current | Approve A at revision 1. | true; latest `reviews` entry `contentsRevision` = `orders.contents_revision` = 1; the row's `order_version` = the Order's version right after the approval. |
| c Stale (C5) | Approve B at revision 1; `setContentsRevision(B, 2)`. | false; `review` `PENDING`, B back in the Review queue, revision-1 approval kept in `reviews`; approve with the pre-seed version → `409`; approve with the current version → `200`, true, second row `contents_revision` 2. |
| e Rejected (C4) | Reject D. | false; approve after reject → `409 STALE_UPDATE`. |
| f Not required | Plain N. | true (review never blocks N; other blockers are Ticket 40's). |

Notes: an unflagged-line change is not exercisable in Ticket 37 (materiality, owner OQ8, is applied by Ticket 39's revision transaction; recorded in evidence for Ticket 39); a late payment (IT-37-04) is N/A in release 1 (COD only, owner decision 2026-12-09).

### IT-37-03 Concurrency: concurrent reviewers and version conflicts
**Cases:** C8 (AC2, AC3): approve vs reject at the same version → one `200`, one `409`, exactly one `order_reviews` row; two rejects → one cancellation, one `ORDER_REJECTED` row; reject vs confirm → one winner; a command sent at the guessed next version (old + 1) while another command holds the lock → `409`, never a second decision or a `500`. **Tags:** `concurrency`, `@cross-08-37`, `@cross-34-37`. Coordination by `CyclicBarrier` (rows a–d, f) or a blocker transaction with the package-private `awaitBlocked(TestDatabase, pid, n)` (row g, section 5), never sleeps.

| Row | Steps | Expected |
| --- | --- | --- |
| a Two approvers | Admin and Moderator approve A with the same version at once. | Exactly one `200`, one `409 STALE_UPDATE`; one review row; never `500`. |
| b Approve vs reject | Moderator approves B while Admin rejects B (same version). | One winner; final state is the winner's (`APPROVED` + status unchanged, or `REJECTED` + `CANCELLED`); one review row; one `ORDER_REJECTED` row only if reject won; no winner assumed. |
| c Approve vs confirm | Moderator approves C while another Moderator confirms C (both with version v). | Both bump `version` under the row lock (D6): one `200`, one `409`; the loser re-reads and succeeds once with the new version; final rows: one confirm status-change row and one approval row. |
| d Reject vs confirm | Reject D while confirming D (same version). | One `200`, one `409`; never `CONFIRMED` and `REJECTED` together; one status-change row. |
| f Two rejects | Admin and Moderator reject H with the same version at once. | One `200`, one `409`; one cancellation, one status-change row, one `ORDER_REJECTED` row. |
| g Guessed next version | Blocker tx `SELECT … FROM orders WHERE id = J FOR UPDATE`; submit approve(v), `awaitBlocked(…, 1)`; submit reject(v+1), `awaitBlocked(…, 2)`; commit the blocker. Same on L with approve(v) then approve(v+1). | Approve `200`, the second command `409 STALE_UPDATE` (the lock order is fixed by `awaitBlocked`; its review-input read runs after the lock wait and sees the approval, D7; answer arrival order is not asserted, responses are written after commit); one `order_reviews` row each, no `ORDER_REJECTED` row for J; never `500` (`uk_order_reviews_approval` not hit). |

### IT-37-04 R1: a catalog flag change cannot fabricate an approval; rejection is not a money refund
**Cases:** C12, C6 (AC1, AC3). **Tags:** `regression`, `@cross-14-37`, `@cross-25-37`.

| Row | Steps | Expected |
| --- | --- | --- |
| a Flag off | Flagged A pending; Admin sets F `requireValidation=false` (catalog update); re-read A. | A still `PENDING`, `dispatchEligible` false, no review row; the snapshot line keeps `require_validation = true`; a rejected flagged R stays `REJECTED`/`CANCELLED`; new Orders of F are `NOT_REQUIRED` (positive control that the edit took effect). |
| b Flag off after approval | Approved B; flag toggled off and on. | B stays `APPROVED` at the same revision; no extra review row. |
| c Flag on (owner OQ7) | Plain N placed; F2 (in N) set `requireValidation=true`; new Order of F2 placed (positive control). | N stays `NOT_REQUIRED`, absent from the Review queue, no review row, accepted lines unchanged; the new Order is `PENDING`. |
| d Rejection keeps money | Reject G. | `moneyFingerprint(G)` before = after: accepted totals, payment `COD`/`NOT_COLLECTED`, no row in any `refund|collection|payment` table; Ticket 34 payment block still "not collected". |

### IT-37-05 Security, authorization, input abuse and log hygiene
**Cases:** C7, C13, C16, C18 (AC3, AC6). **Tags:** `security`, `@cross-03-37`, `@cross-08-37`. Runs in step T6 only (after the T4 routes exist). `OutputCaptureExtension`. Single owner of the full denied-path matrix.

| Request | Expected |
| --- | --- |
| Approve/reject/Review queue with no Bearer; with a signed-out session's token | `401 AUTHENTICATION_REQUIRED`, nothing stored |
| As Customer, DeliveryPerson | `403 ACCESS_DENIED`, nothing stored |
| Guest sending its `MW_GUEST_ORDER` cookie explicitly (no Bearer) | `401`; the cookie never authorizes staff routes |
| Moderator demoted to Customer after sign-in, then approves, rejects and reads the Review queue | `401` each (Ticket 08 revokes sessions), state unchanged |
| Moderator; Admin; Super Admin (inherits) | `200` |
| Unknown well-formed id; `not-a-uuid`; upper-case id | `404 NOT_FOUND`; nothing echoed |
| `…/approve/`, `…/reject/`, `%2F`, `..`, `%00` path forms (V1) | never reach the handler (firewall `400`, CSRF `403`) |
| Reject with missing, `null`, non-string, empty, whitespace-only reason; 501 UTF-16 code units after strip; 499 characters plus one emoji (501 units); control characters other than line feed; invalid UTF-8 | `400 INVALID_REQUEST`, reason not echoed, nothing stored; positive control: 1 and 500 units, 498 characters plus one emoji (500 units) (after strip, one of them Bangla), and a reason with a leading and trailing U+00A0/U+202F (kept and counted, D10) accepted and stored whole |
| Approve with `note` or any extra key; `version` missing/negative/string | `400 INVALID_REQUEST` |
| Field authorization: body carrying `actor`, `occurredAt`, `status`, `review`, `decision` | `400`, nothing stored (actor is always the principal) |
| Body over the request-size limit (post-authorization limit, D1, as `STAFF_ORDER_CONFIRM`) | With a Moderator Bearer `400 INVALID_REQUEST`; without a Bearer `401` |
| `Content-Type: text/plain` | `415 INVALID_REQUEST` |
| `GET` on command paths; `PUT`/`DELETE` with a JSON body (Moderator Bearer) | `GET` `401`, `PUT`/`DELETE` `403` (deny-by-default outside the matchers; CSRF on commands, as `StaffOrderSecurityTest` U-B7) |

- **Projections:** staff bodies hold no guest verifier/binding, password, address book, full profile (Ticket 34 Moderator boundary); customer and guest bodies hold no `forbiddenReviewKeys` and no reason text.
- **Logs** (approve, reject, refusals, notice processing): no reason text, Tracking Number, recipient name, mobile, email, password form, guest token. Positive control: `HTTP response status=` lines present.
- **Route inventory (V3):** owned by `RouteAccessIT#everyMappedRouteHasARow` (the Ticket 34 inventory test was merged into it); not repeated here.

### IT-37-06 Recovery: lost answers, rollback, restart
**Cases:** C9, C10 (AC2, AC3). **Tags:** `recovery`, `@cross-26-37`.

| Row | Steps | Expected |
| --- | --- | --- |
| a Lost database connection | A proxied process (`notifications.process(api.database().applicationProperties(proxy.port()), overrides, …)`, `DisconnectableTcpProxy`; `process` forces `socketTimeout=3`, so `overrides` sets `spring.datasource.url` to the proxied URL with `socketTimeout=15`); a direct-connection blocker holds `SELECT … FROM orders WHERE id = :id FOR UPDATE`; send approve to the proxied app, `awaitBlocked(…, 1)`, `proxy.disconnect()`, roll back the blocker, reconnect. Same for reject. (The request authenticates before the lock wait, so the drop hits the review transaction; replay is IT-37-01g; the real lost response is E2E-37-12b.) | Connection lost during the lock wait, before any write: bounded `500 INTERNAL_ERROR`, nothing echoed; nothing written (still `PENDING`, version unchanged, no review or status-change row, no new outbox row); the retry, polled until `200` as `AccountCartRegressionIT` Rec-3, succeeds once. (Mid-transaction rollback after earlier writes is proven by row b.) |
| b Rollback (C9) | Fixture Orders placed first (the `outbox_events` trigger also fails checkout). Sub-rows: approve with `withFailingTrigger("order_reviews")`; reject with it on `order_status_changes`; reject with it on `outbox_events`. | `500 INTERNAL_ERROR` echoing nothing; review still `PENDING`, status and version unchanged, no review or status-change row, no new outbox row; retry after removing the trigger succeeds once. |
| c Restart | Approve A; drain G's placement notice; reject guest G; `api.restart(DiscountTestApi.TODAY)`; read staff and customer views and the gate. | States, revisions and gate results persist; G's notice written before the restart is delivered once after it (`runOnce`): one SMS to G's delivery mobile, no email; calls = distinct dedupe keys. |
| d Notice failure | Drain the placement notices; script SMS `REJECT`; reject; `runOnce`. | Rejection and cancellation stay committed; delivery `FAILED`; the staff notification status read shows it. |

### IT-37-07 Durable rejection notice
**Cases:** C10 (AC3). **Tags:** `contract`, `@cross-26-37`. Worker off; placement notices drained before the reject (section 7 setup); each row then delivers with `NotificationWorker.runOnce(now)` and asserts only `ORDER_REJECTED` deliveries.

| Row | Expected |
| --- | --- |
| a Intent with rejection | The reject transaction writes exactly one `ORDER_REJECTED` outbox row for every rejected Order; Ticket 26's worker processes it with the existing dedupe/backoff and reads the reason at send time from `order_reviews` (Ticket 26's E14 `NotificationRepository` boundary now also reads `order_reviews`, reason only, D9). `ck_outbox_events_type` admits it. |
| b No intent otherwise | Approvals (owner OQ6), refused, stale and replayed commands write no new outbox row (`orderEventCounts` delta 0). |
| c Channels (owner OQ1, = `ORDER_PLACED`) | Account with email: SMS to the delivery mobile + email to the account email. Account without email: SMS only. Guest with checkout email: SMS only (checkout email unused). Guest without email: SMS only. Email removed from the account before fan-out: SMS only. |
| d Content (owner OQ3) | SMS and email body exactly "Medi Wish: your order {TN} was not approved and has been cancelled. Reason: {reason}"; email subject exactly "Your Medi Wish order {TN} was not approved"; the reason verbatim (stripped as stored; apostrophes, braces and a line feed kept); no staff name or password; never "refunded". A Bangla reason is captured verbatim (UTF-8) in SMS and email. |
| e Uniqueness | `uk_outbox_events_order (order_id, event_type)` holds; one notice per Order. |

### IT-37-08 Migration and data integrity
**Cases:** C19 (AC6). **Tags:** `migration`. Runs in step T2 (with the changeset).

- **Empty schema:** full changelog installs; `order_reviews` empty; rerun is a no-op.
- **Upgrade from `032-guest-password-email`** (the last changeset in `db.changelog-master.yaml` order): migrate up to it (`Migrations.applyBefore`), insert a flagged and a plain Order, each `PLACED` and `CONFIRMED`, apply `037-manual-order-review`. `orders` unchanged apart from `contents_revision = 1`; `order_lines`, `order_status_changes`, `outbox_events`, `users` unchanged; existing flagged Orders read `PENDING`, plain ones `NOT_REQUIRED`; the gate, computed as `ReviewState.of(flagged, rejected, approvedCurrent).permitsDispatch()` from SQL-read inputs (the class lives in `bd.mediwish.order`, where `of` is reachable), is false for the flagged ones.
- **Constraints by name**, each proven by one violating insert (`Migrations.refused`): `ck_order_reviews_decision`, `ck_order_reviews_reason` (approval with reason, rejection with blank reason), `ck_order_reviews_revision`, `ck_order_reviews_version`, `uk_order_reviews_version`, `uk_order_reviews_approval` (second approval of one revision), `uk_order_reviews_rejection` (second rejection), `reason VARCHAR(500)` length, `ck_orders_contents_revision`, `ck_orders_status`, `ck_order_status_changes_transition` (`CONFIRMED → PLACED` still fails; `PLACED|CONFIRMED → CANCELLED` passes), `ck_outbox_events_type` (unknown type). Actor FK `ON DELETE SET NULL`: deleting the actor keeps the row with a null actor.
- **V4 upgrade snapshots:** the existing helpers that snapshot `orders` rows drop `contents_revision` in their `rows()` (as Ticket 34 dropped `version`): `OrderNotificationMigrationIT`, `OrderConfirmationMigrationIT`, `GuestOrderSearchMigrationIT`, `GuestOrderCredentialMigrationIT`, `GuestPasswordEmailIT`, `GuestPasswordRegenerationIT`.
- **Forward-fix:** additive changesets only; the docs page records the rollback.

### IT-37-09 Statement counts and bounds
**Cases:** V2 (AC6). **Tags:** `performance` (Hibernate `Statistics`, as `StaffOrderPerformanceIT`; every review statement is a native query on the `EntityManager`, P3). Recorded, no SLA (Ticket 59).

- Approve = lock + review inputs + update + review insert + detail; reject = lock + review inputs + update + review + status change + outbox + detail (D7/D8: the lock and the review-input read are separate statements); constant, independent of line count and of reviews on other Orders.
- Review queue: count independent of page fill; page size 20 (Ticket 34); over-large or negative page `400`. Detail: +1 statement (reviews).
- Ticket 34 queue/detail and Ticket 33 account detail: count delta recorded (`StaffOrderPerformanceIT` updated: not-found detail delta `detailOne - 3`, its V2 page SQL follows the new `PAGE` query); Ticket 25 checkout count unchanged (`CheckoutPerformanceIT`). EXPLAIN on 10 000 Orders recorded (V2).

## 8. Playwright API contract cases (packaged jar)

File `frontend/tests/browser/manualReviewApi.spec.ts`, project `chrome` only (`test.skip(testInfo.project.name !== 'chrome', …)`). Tags `@t37`, `@t37-T5`.

### API-37-01 Approve: exact shapes and revision
**Cases:** C1, C2, C3 (AC1, AC2, AC5). **Tags:** `@cross-34-37`.
**Given:** Moderator and Admin `ApiSession`s, flagged account Order A, plain Order N.
**Steps:** `tableFingerprints` (minus session tables, `outbox_events`, `notification_deliveries`); Moderator and Admin read the queue (`?review=PENDING`) and A's detail; fingerprints again; Moderator approves A; reads detail and queue; reads the detail of N.
**Expected:** exact key sets (`expectReviewBlock`, `expectStaffOrderDetail` as extended with `reviews`), `no-store`, `X-Request-ID`, no `Set-Cookie` except the tolerated expired `XSRF-TOKEN` (Ticket 34 deviation 2); A moves `PENDING` → `APPROVED` with one `reviews` entry, `contentsRevision` 1, `reason` null; the reads change no table and give Admin and Moderator identical projections; A listed with `review` `PENDING` before and absent from the Review queue afterwards; N `NOT_REQUIRED`, `reviews: []`; `acceptedSnapshot(A)` unchanged.

### API-37-02 Reject: shapes and customer/guest projections
**Cases:** C6, C14 (AC3, AC5). **Tags:** `@cross-30-37`, `@cross-33-37`.
**Given:** flagged guest Order G (password kept in test memory), flagged account Order B of Customer K.
**Steps:** Admin rejects G and B with reasons; guest lookup and `current`; K reads history list and detail.
**Expected:** staff detail `REJECTED` + `CANCELLED` with the reason in `reviews`; guest and account views show status `CANCELLED` with unchanged key sets, no `forbiddenReviewKeys`, no reason text, no "not approved"; `moneyFingerprint` unchanged. (Log and password-form scans: E2E-37-14, IT-37-05.)

### API-37-03 Refusal matrix on the packaged build
**Cases:** C4, C7, C13 (AC3, AC6). **Tags:** `@security`.
**Expected:** one envelope check per code on the packaged jar (IT-37-05 owns the full matrix): no Bearer `401`, Customer `403`, unknown id `404`, blank reason `400`, `text/plain` `415`, stale version `409 STALE_UPDATE`; each bounded (`{code,message,requestId}`, `X-Request-ID`, `no-store`); `tableFingerprints` (minus session tables, `outbox_events`, `notification_deliveries`) taken before the first refusal and after the last is unchanged. Paired positive control afterwards: one accepted approve.


## 9. Browser cases

### T5: integration and contract (`manualReviewPages.spec.ts`)

#### E2E-37-01 A Moderator approves a flagged Order; it persists and stays separate from fulfillment
**Cases:** C1, C3, C11, C14, C17 (AC1, AC2, AC5). **Tags:** `@t37`, `@t37-T5`, `@cross-25-37`, `@cross-34-37`, `@cross-33-37`.
**Given:** flagged Product F; Customer K signed in on context 1; Moderator M on context 2 (`staffContext`); `recordPage` on both.
**Steps:**
1. K checks out F × 2 in the browser (account Order A).
2. M opens **Orders** → **Review** tab, finds A (`queueUi(page).showRow`), opens it.
3. M reads the chips ("Placed", "Review pending") and the Manual review card, presses **Approve** (secondary; **Confirm order** is primary), confirms **Approve** in "Approve this order?".
4. M reloads; returns to the Review tab and the Placed tab; reopens A and presses **Confirm order**.
5. K opens **My orders** → A.
**Expected:**
- Step 3: live region "Order approved."; chip "Approved"; card gone; History disclosure "Approved · time · M".
- Step 4: state persists after reload; A gone from the Review tab and still in Placed with Review column "Approved"; **Confirm order** still offered, and after it the chip stays "Approved" (C11).
- Step 5: K sees A as "Confirmed" (step 4 confirmed it), no reviewer name, no review text.
- Database: one `order_reviews` `APPROVED` row by M with `contents_revision` 1; `acceptedSnapshot(A)` and `orders.contents_revision` unchanged; status `PLACED` until step 4's confirm, then `CONFIRMED`; no `ORDER_REJECTED` or approval outbox row.

#### E2E-37-02 An Admin rejects a flagged guest Order with a reason; the guest sees "Cancelled" only
**Cases:** C6, C10, C14, C17 (AC3, AC5). **Tags:** `@t37`, `@t37-T5`, `@cross-30-37`, `@cross-26-37`, `@cross-08-37`, `@cross-44-37`.
**Given:** guest Order G with F via `placeGuestOrderInBrowser`; Admin on a separate context; G's `ORDER_PLACED` SMS awaited `SENT` (`awaitDeliveryState` with the event filter), then `captureNames` baseline (as `staffOrdersPages.spec.ts`).
**Steps:** Admin opens G, presses **Reject order**, types a reason, confirms **Reject order**; reloads; opens the **All** tab. Admin searches staff guest orders by G's mobile. The guest tracks G at `/track` and reloads `/track/order`. Await G's `ORDER_REJECTED` SMS `SENT`.
**Expected:** live region "Order rejected and cancelled."; after reload chips "Cancelled", "Rejected"; History "Rejected · time · Admin" with the reason on the next line, then "Cancelled · time · Admin" (same time; review entry first); no Manual review card and no **Confirm order**; All tab row of G shows "Cancelled" and "Rejected"; guest-order search row of G shows "Cancelled". Guest page shows "Cancelled" and neither the reason nor "not approved", and no other Order or profile data. Exactly one new capture for G's Tracking Number since the baseline: an SMS to G's delivery mobile reading "Medi Wish: your order {TN} was not approved and has been cancelled. Reason: {reason}" with the reason verbatim; no email (guest). `moneyFingerprint(G)` unchanged; the staff payment block still reads "Cash on Delivery · not collected", no refund wording.

#### E2E-37-03 Rejecting without a valid reason is refused (important failure, with reload)
**Cases:** C7 (AC3). **Tags:** `@t37`, `@t37-T5`, `@cross-34-37`.
**Given:** flagged Order B; Moderator signed in.
**Steps:** open B, **Reject order**, leave the reason empty and confirm; type only spaces and confirm; fill 501 non-space characters and confirm; reload; then a valid reason (positive control).
**Expected:** field error announced (`role="alert"`) and focus on the field, no reject request sent for empty, whitespace-only or 501 characters (counter reads 501/500; client check mirrors D10 and implementation §7.2, no truncating `maxLength`); after reload B is still "Review pending" and status unchanged, no review row; the valid reason then rejects once.

#### E2E-37-04 Only flagged Orders enter the Review tab; no upload, no automatic or partial decision
**Cases:** C1, C2, C15 (AC1, AC4). **Tags:** `@t37`, `@t37-T5`, `@cross-25-37`, `@cross-34-37`.
**Given:** flagged A, mixed C, plain N for one Customer K.
**Steps:** Moderator opens the Review tab, then each detail. K opens each Order on **My orders**.
**Expected:** A and C in the Review tab, N not; N's queue row says "Not needed", its detail has no review chip and no Manual review card; C's card acts on the whole Order (no per-line approve/reject); C marks only F's line for review. No file input on any staff review or customer Order page; placement left A and C "Review pending" (nothing auto-approved).

### T6: regression, security and recovery (`manualReviewRegression.spec.ts`)

#### E2E-37-11 Staff demoted with the review dialog open
**Cases:** C13 (AC3, AC6). **Tags:** `@t37`, `@t37-T6`, `@security`, `@cross-03-37`, `@cross-08-37`.
**Given:** flagged A; Moderator M (role restored in `finally`).
API role refusals are IT-37-05's and API-37-03's; the unchanged staff route guard is E2E-34-11 (`@t34` rerun); this case checks demotion with the dialog open.
**Steps:** 1. M opens A; the Super Admin demotes M; M presses **Approve** in the open dialog. 2. M re-promoted, signs in, approves once.
**Expected:** 1 `401`, page to `/sign-in`, A still pending, no review row. 2 one review row by M.

#### E2E-37-12 Double submit and lost answers
**Cases:** C17, C8 (AC2, AC3). **Tags:** `@t37`, `@t37-T6`, `@recovery`.
**Given:** a fresh flagged fixture Order per sub-case (account, API-placed); Moderator M signed in with its detail open.
**Steps:** (a) `holdNext(isApproveRequest)`, double-click the dialog's **Approve**, release. (b) `loseFirstResponse(isApproveRequest)`: server commits, browser sees failure. (c) `holdNext` released with `fail` before reaching the server, then **Try again** and approve again. (d) Same three on reject.
**Expected:** (a) control disabled while held; one request; one review row. (b) the detail reloads, the latest `reviews` entry is M's approval, so `manualReview.wentThrough` shows; no second POST. (c) state first (implementation §7.2): the reload still shows review `PENDING`, so the error alert with **Try again** shows (reload only, never re-sends), not `wentThrough`; nothing stored; the new approve succeeds once. (d) one rejection, one `ORDER_REJECTED` row.

#### E2E-37-13 Concurrent reviewers
**Cases:** C8, C17 (AC2, AC3). **Tags:** `@t37`, `@t37-T6`, `@cross-08-37`, `@cross-34-37`.
**Steps:** Admin and Moderator open the same pending Order; Admin approves; Moderator (stale page) rejects with a reason.
**Expected:** the stale reviewer gets `409 STALE_UPDATE`; the page reloads itself, shows `staffOrders.stale` and the approval; one review row; no `ORDER_REJECTED` row.

#### E2E-37-14 Private data stays out of URLs, titles, storage, console and logs
**Cases:** C18 (AC6). **Tags:** `@t37`, `@t37-T6`, `@security`.
**Given:** the `test-api.log` offset; flagged account and guest Orders with typed recipients and distinctive reasons; one reason is markup (`storefrontSupport.ts` `injection` payload plus a line feed), the page under `watchForInjection`.
**Expected:** the markup reason shows as literal text in History, also after reload, with no dialog, script or console error, and its SMS capture is verbatim. Tracking Numbers, reasons, recipient names, mobiles, emails and the guest password (`secretForms`, each also through `encodedForms`) appear in no recorded URL (Order ids only as path segments), title, `storedText`, console message or complete log line after the offset (poll for the sign-out's correlated status line first); every review page and answer is `no-store`.

#### E2E-37-15 Load failures and honest states
**Cases:** C1, C17 (AC1). **Tags:** `@t37`, `@t37-T6`, `@outage`, `@recovery`.
**Steps:** fail the Review-tab load and the detail load (`holdNext` → `fail` with `isReviewQueueRequest` and the existing `isStaffDetailRequest` from `staffOrdersSupport.ts`), press **Try again**; while M's detail is open, another reviewer approves through the API; M reloads.
**Expected:** alerts with **Try again**, never "No orders waiting for review." or "Not needed" in place of a failure; **Try again** reloads only (no command sent); after reload the other reviewer's approval shows.

#### E2E-37-16 A contents revision after approval requires renewed review
**Cases:** C5 (AC2). **Tags:** `@t37`, `@t37-T6`, `@regression`.
**Steps:** approve flagged B; `setContentsRevision(B, 2)` (Ticket 39 stand-in); Moderator reloads; approves again.
**Expected:** after the seed, chip "Review pending" and the Manual review card are back, B is in the Review tab, History keeps the first "Approved" line; after the second approval the detail answer's `reviews` holds two `APPROVED` entries with `contentsRevision` 1 and 2. (Button text stays **Approve**; the "Approve contents vN" label belongs to Ticket 39.)

### T7: sanity, accessibility and layout

#### E2E-37-20 Smoke (Sanity) — `manualReviewSmoke.spec.ts`
**Cases:** C1, C3, C17 (AC1, AC2, AC5). **Tags:** `@t37`, `@t37-T7`, `@smoke`.
**Steps:** API account Order of flagged F for a fresh Customer; a Moderator signs in, opens **Orders** → **Review**, opens the Order, approves; reloads.
**Expected:** "Review pending" before, "Approved" after reload; `findInQueue(session, tn, 'REVIEW')` is `null` through the API, and the row is not on the shown Review page; one review row with `contents_revision` 1. Duration recorded in evidence, not asserted.

#### E2E-37-21 Keyboard, focus, labels, 375 px and 1280 px — `manualReviewA11y.spec.ts`
**Cases:** C17 (AC6). **Tags:** `@t37`, `@t37-T7`, `@a11y`, `@compat`.
**Expected:** keyboard-only approve and reject (Tab to the control, Enter, type reason, Tab to confirm, Enter; Escape closes the dialog, returns focus, sends nothing); dialog traps focus; reason field labelled "Reason (sent to the customer as written)" with its /500 counter and error announced; approve dialog has no note field; review state as text, not colour alone; `expectTargets` (44 px) at both widths; amber focus ring (`accentColour`); `horizontalOverflow` 0 for the Review tab (table scroll container allowed), detail card, dialogs, the rejected Order on `/track/order` and `/account/orders/{id}`, and the Review tab's empty state (layout only: `page.route((url) => isReviewQueueRequest(url, 'GET'), …)` fulfils `route.fetch()`'s real response with json `{items:[],page:0,size:20,totalItems:0}`, keeping `Cache-Control: no-store` and `X-Request-ID` for `expectStaffJson`, since the shared schema always holds earlier Orders; the empty copy is U-F2's) and failure state (`holdNext(isReviewQueueRequest)` → `fail`, as E2E-37-15). English copy from `messages/` (unit-checked in T3).

### T8: demonstration — `manualReviewDemo.spec.ts`

#### E2E-37-30 Demonstration
**Cases:** implementation plan section 1 demo. **Tags:** `@t37`, `@t37-T8`. Skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository (as `staffOrdersDemo.spec.ts`).
Runs: flagged, mixed and plain Orders; the Review tab; a Moderator approval surviving a confirm; an Admin rejection with reason cancelling a guest Order and its SMS notice; a blank reason refused; a flag change not approving; a refused Customer on the staff page. Writes `steps.txt` per project with the revision and fixed-phrase PASS lines holding no Tracking Number, id, password, mobile, address or reason.

## 10. Node integration test

**N-37-01** (Sanity, failure path), now in `frontend/tests/staffOrders.integration.test.ts`, explicit `120_000` ms timeout (as N-34-01). Steps as first written; the anonymous `401` and Customer `403` are now `RouteAccessIT`, and the second-approve `409` is `ManualReviewIT`.
1. Harness-free: the approve route for a well-formed random Order id without a Bearer → `401 AUTHENTICATION_REQUIRED` (the positive control: before the route exists and is CSRF-exempt, CSRF answers `403`); secondary, a fresh Customer on the same call → `403 ACCESS_DENIED` (passes today through CSRF too, so it is not the control).
2. Under the harness (`it.skipIf` without `MEDI_WISH_TEST_SCHEMA`): a Moderator (`grantRole`) finds a flagged Order placed through the API by a fresh Customer without an email (`placeOrderAsCustomer` pattern, its Product draft overridden to `requireValidation: true`), rejects with a whitespace-only reason → `400 INVALID_REQUEST` (nothing echoed, still `PENDING`), then approves → `200 APPROVED`; a second approve with the old version → `409 STALE_UPDATE`.

## 11. Cross-story cumulative cases

| Story | Tag | Cases | Shared contract and expected result |
| --- | --- | --- | --- |
| 03 sessions | `@cross-03-37` | E2E-37-11, IT-37-05 | Signed-out and revoked sessions refused (`401`); every staff case crosses the 10 s refresh |
| 08 staff roles | `@cross-08-37` | E2E-37-02, 11, 13; IT-37-03, 05 | Admin and Moderator review (S6); Customer/DeliveryPerson `403`; demotion revokes at once |
| 14 catalog edits | `@cross-14-37` | IT-37-04 | `requireValidation` edits affect new Orders only; never approve an existing one |
| 25 checkout | `@cross-25-37` | E2E-37-01, 04; IT-37-01, 04 | Line snapshot `require_validation` drives derivation; accepted lines and totals immutable under review |
| 26 notifications | `@cross-26-37` | E2E-37-02; IT-37-06, 07 | `ORDER_REJECTED` commits with the cancellation; same worker and `ORDER_PLACED` channel rule (SMS always, account email when present); failure leaves the rejection intact |
| 30 guest tracking | `@cross-30-37` | E2E-37-02; API-37-02; IT-37-01e | Guest sees its own Order as "Cancelled" only; `current` key set unchanged, no reason or review internals |
| 33 account history | `@cross-33-37` | E2E-37-01; API-37-02; IT-37-01e | Detail/list show "Cancelled" with unchanged key sets, no reason or reviewer identity; `orderHistorySupport` accepts `CANCELLED` |
| 44 staff guest-order search | `@cross-44-37` | E2E-37-02 | Search lists a rejected guest Order as "Cancelled" (`staffGuestOrders.ts` accepts `CANCELLED`, D17) |
| 34 staff Orders | `@cross-34-37` | E2E-37-01, 03, 04, 13; API-37-01; IT-37-01h, 02, 03c/d | `review` grows from derived `PENDING`/`NOT_REQUIRED` to recorded states; Confirm still works, does not invalidate approval, and is refused on a rejected Order |

Tickets 35, 38, 39, 40 (not built) get no pairwise case; Ticket 45 (guest password, `CANCELLED` read-back) reruns in section 13.

## 12. Sanity (post-merge into `dev`)

**Exactly:** **E2E-37-20** (smallest happy journey, Chrome and Edge), **N-37-01** (permission and validation failure; its harness half also runs), and **`npm run probe`** (liveness/readiness, unchanged tool). Nothing else runs after the merge.

## 13. Existing suites: extend, update or rerun

**Edited by Ticket 37** (record each change on the mirror page; never delete coverage): `staffOrdersSupport.ts` (+ unit rows): `reviewStates` grows to `APPROVED`/`REJECTED`; the item/detail status list (`PLACED`, `CONFIRMED`, `CANCELLED`) is split from the queue filter list (`PLACED`, `CONFIRMED`, `REVIEW`, `ALL`), so `?status=CANCELLED` stays invalid (V5); `queueQuery`, `expectQueueQuery`, `expectQueuePage` (`REVIEW` sorts ascending like `PLACED`, and its items are status `PLACED`/`CONFIRMED` with `review` `PENDING` instead of `item.status === filter`), `findInQueue`, `staffOrdersCopy` (tabs, review, status), `historyEntryKeys` and `queueUi` take the Review tab and filter; `staffDetailKeys`/`expectStaffOrderDetail` take `reviews` and the expected `review` instead of deriving `PENDING`/`NOT_REQUIRED` from the lines, check `version` against SQL `orders.version` (approvals bump it without a transition) instead of `transitions.length`, and accept transitions `CONFIRMED` and/or a final `CANCELLED` after `PLACED`/`CONFIRMED`; new unit rows for each in `staffOrdersSupport.test.ts`; `guestOrdersSupport.ts` `expectGuestPage` validates with the item status list; `orderHistorySupport.ts` and `guestTrackingSupport.ts` accept the `CANCELLED` status and assert no reason or "not approved" text; `notificationStatus.ts` only if the new event needs a filter value; negative fixtures that use a now-valid value switch to `'SHIPPED'` (status) or `'ON_HOLD'` (review) in `staffOrdersSupport.test.ts`, `orderHistorySupport.test.ts`, `guestOrdersSupport.test.ts` (and the other V5 sites), and `customerOrderStatuses` gains `CANCELLED`. Ticket 34's `E2E-34-05` assertion "review stays pending after confirmation" remains true and is kept. Mirrors under `frontend/docs/tests/...` and the index; new pages for `manualReviewSupport.ts`, `manualReviewSupport.test.ts`, the manualReview Node test (now `tests/staffOrders.integration.test.ts`) and each new spec; `frontend/docs/ticket-37-e2e.md` records the plan and verification.

**Rerun unchanged as focused guards:** `@t34`, `@t33`, `@t30`, `@t44`, `@t45`, `@t26` (`orderNotificationsApi.spec.ts`) and N-26-01, N-34-01, `@t25` (`checkout*.spec.ts`), `staffRoles*.spec.ts`, catalog `requireValidation` cases (`E2E-14-28` in `catalogApi.spec.ts`, `E2E-14-38` in `catalogUi.spec.ts`), `privacy.spec.ts`. Backend (except the updated classes below): `StaffOrder*IT`, `OrderHistory*IT`, `GuestOrder*IT` (includes `GuestOrderSearch*IT`), `GuestPassword*IT`, `OrderNotification*IT`, `OrderMigrationIT`, `OrderConfirmationMigrationIT`, `CheckoutIT`, `CheckoutPerformanceIT`, `CatalogRegressionIT`, `RoleAuthorizationIT`, `StaffRole*IT`, `SessionIT`. Not unchanged (implementation 8.3 updates): `StaffOrderAccessIT` (IT-34-04 route inventory, five → seven routes; sole V3 owner), `StaffOrderIT`, `OrderHistoryIT`, `GuestOrderTrackingIT`, `GuestOrderSearchIT` (`CANCELLED` read-back); `StaffOrderPerformanceIT` not-found detail delta becomes `detailOne - 3` and its V2 page SQL follows the new `PAGE` query; the V4 snapshot helpers listed under IT-37-08; `NotificationTestApi` and `GuestPasswordEmailRegressionIT.settle()` event-type lists (V6); `ConcurrentDiscountIT` (`awaitBlocked` made package-private, section 5; its mirror page updated).

**Story close (T8, cumulative):** backend `.\mvnw.cmd -o verify`; frontend `npm run verify`, `npm run test:integration` and `npm run probe` under the harness; the focused browser sets above on Chrome and Edge. Record the delivered-story set and jar SHA-256.

## 14. Owned by unit tests (U1, T2–T4), not repeated here

Review-required derivation from the line snapshot; state transitions (`PENDING`→`APPROVED`/`REJECTED`, `APPROVED`→`PENDING` on a covered content change, terminal `REJECTED`); revision coverage and the gate predicate; rejection effects (status, notice, no money); reason validation (1–500 after strip) and the note-free approve body; version check; route role guards (`web/*SecurityTest`); request/response mapping; client states (panel, dialog, stale, lost answer, failure); English message keys; `manualReviewSupport.test.ts`, `ManualReviewTestApiTest`.

## 15. Traceability

| C (implementation plan 8.1) | Cases |
| --- | --- |
| C1 Review queue | IT-37-01b; API-37-01; E2E-37-01, 04, 15, 20 |
| C2 derivation | IT-37-01a, 02a/f; API-37-01; E2E-37-04 |
| C3 approve | IT-37-01c; API-37-01; E2E-37-01, 20; N-37-01 |
| C4 refused commands | IT-37-01g, 02c/e; API-37-03; N-37-01 |
| C5 stale approval, gate | IT-37-02b/c; E2E-37-16 |
| C6 reject | IT-37-01d/i, 04d; API-37-02; E2E-37-02 |
| C7 reason and body validation | IT-37-05; API-37-03; E2E-37-03; N-37-01 |
| C8 concurrency | IT-37-03; E2E-37-12, 13 |
| C9 rollback | IT-37-06a/b |
| C10 rejection notice | IT-37-06c/d, 07; E2E-37-02 |
| C11 confirm interplay | IT-37-01h; E2E-37-01 |
| C12 catalog flag change (R1) | IT-37-04a–c |
| C13 roles | IT-37-05; API-37-03; E2E-37-11; N-37-01 |
| C14 customer views "Cancelled" only | IT-37-01d/e/i; API-37-02; E2E-37-01, 02 |
| C15 exclusions | IT-37-01f; E2E-37-04 |
| C16 malformed ids and paths | IT-37-05 |
| C17 browser journeys | E2E-37-01, 02, 12, 13, 15, 20, 21 |
| C18 privacy | IT-37-05; API-37-02; E2E-37-14; Moderator pricing/user-admin `403`: `RouteAccessIT`, `@t34` E2E-34-10 and `staffRolesPricing.spec.ts` reruns (section 13) |
| C19 migration | IT-37-08 |

AC coverage: AC1 C1, C2, C12; AC2 C3, C5, C11; AC3 C6, C7, C10 (refund part N/A, COD); AC4 C15; AC5 C14, C17, API-37-01..03, N-37-01; AC6 all cases and section 13.

| Required test | Cases |
| --- | --- |
| I1 | IT-37-02 (gate, revision identity), IT-37-01c/d and IT-37-03 (approve/reject through the staff API); E2E-37-01, 02 (browser) |
| Contract + acceptance; one important failure with reload | IT-37-01, API-37-01..03, E2E-37-01, 02; E2E-37-03 (failure with reload) |
| R1 (`regression`) | IT-37-04 (plus IT-37-02, E2E-37-16 for stale approval) |
| Sanity | E2E-37-20, N-37-01, `npm run probe` |
| Security/privacy | IT-37-05, API-37-02, 03, E2E-37-11, 14 |
| Concurrency/recovery | IT-37-03, 06; E2E-37-12, 13, 15 |
| Migration | IT-37-08 |
| Performance/resources | IT-37-09 |
| Accessibility/compatibility | E2E-37-21; Chrome and Edge for every browser case |
| UAT | E2E-37-30 plus API/SQL output of IT-37-02 and IT-37-04 |

Counts: backend IT 9 classes (the unflagged-change case is recorded as not exercisable until Ticket 39, IT-37-02 notes); Playwright API 3; browser 13 (T5 4, T6 6, T7 2, T8 1); Node 1. Unused or retired ids (API-37-04, E2E-37-05..10, 17..19, 22..29; rows IT-37-02d and IT-37-03e) are not reused.

## 16. Commands (Windows PowerShell)

From the worktree, cluster 55433 up; throwaway role exactly as Ticket 26 section 11.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
# backend (no jar API running)
.\mvnw.cmd -o test "-Dtest=ReviewStateTest,ManualReview*Test,StaffOrder*Test,ChannelRuleTest,OrderMessagesTest,**/web/*SecurityTest"
.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=ManualReview*IT"
.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=*IT" "-Dgroups=regression"
.\mvnw.cmd -o -q -DskipTests package
# frontend
# $env:MEDI_WISH_TEST_PORT_SHIFT='100'   # only if 18115 or 3115 is busy
npx vitest run --project unit tests/manualReviewSupport.test.ts tests/staffOrdersSupport.test.ts tests/orderHistorySupport.test.ts tests/guestOrdersSupport.test.ts tests/guestTrackingSupport.test.ts
npx playwright test --project=chrome --grep "@t37-T5"
npx playwright test --grep "@t37"
npx playwright test --grep "@cross-(03|08|14|25|26|30|33|34|44)-37"
npx playwright test --grep "E2E-37-20"                         # sanity
node --input-type=module -e "import { execSync } from 'node:child_process'; const { default: startTestApi, apiUrl } = await import('./tests/browser/testApi.ts'); const stop = await startTestApi(); try { execSync('npx vitest run --project integration tests/staffOrders.integration.test.ts -t N-37-01 && npm run probe', { stdio: 'inherit', env: { ...process.env, MEDI_WISH_API_URL: apiUrl } }); } finally { await stop(); }"
npx tsc --noEmit; npx eslint tests --max-warnings 0
```

Record revision, date, commands, counts per file and browser, and environment blocks (separately from failures) under the ticket's `evidence/` and `frontend/docs/ticket-37-e2e.md`.

## 17. Owner decisions

Decided 2026-12-09; recorded in the implementation plan's section 13 (OQ1–OQ8) and its decisions D5 and D12. This plan's former questions map as follows:

| Former | Answer and source |
| --- | --- |
| OQ-1 review statuses | Implementation D5: review while `PLACED` or `CONFIRMED` (ORDER-LIFECYCLE "Staff can record approval during preparation", "Staff may cancel before `OutForDelivery`"; ADR-0029 "Staff may review during preparation") |
| OQ-2 approval note | Owner OQ5: no note |
| OQ-3 customer view, reason form | Owner OQ4: "Cancelled" only; owner OQ2: free text 1–500, verbatim in the notice |
| OQ-4 notice channels | Owner OQ1: `ORDER_PLACED` rule; owner OQ3: wording |
| OQ-5 approval notice | Owner OQ6: none in Ticket 37 (deferred) |
| OQ-6 flag turned on later | Owner OQ7: placement snapshot decides |
| OQ-7 materiality | Owner OQ8: removal or quantity change of a flagged line (Ticket 39 applies it) |
| OQ-8 withdrawal, approve → reject | Owner OQ7: no withdrawal; reject after approve is `409` (D5); a re-review pending after a revision may end in rejection (D5: any `PENDING` review) |
| OQ-9 sort, dashboard count | Implementation D12: Review tab oldest first (Ticket 34 owner OQ6 precedent); implementation section 1: queue counts belong to Ticket 48, no dashboard case here |

## 18. What the implementation provides (answered in implementation plan 8.4)

- **P1** `ReviewState.permitsDispatch()` (D15: `public` enum, `public permitsDispatch()`, package-private `of(...)`); IT helper `dispatchEligible(orderId)`; not projected as its own key.
- **P2** `orders.contents_revision` (D3), distinct from `version`; seed `setContentsRevision`.
- **P3** Native queries on the JPA `EntityManager`.
- **P4** `ORDER_REJECTED` through the Ticket 26 outbox and worker; `ck_outbox_events_type`, `ck_orders_status` widened; no new sender.
- **P5** Same `review` key with widened values; new detail key `reviews`; Ticket 34 helper updates in section 13 and implementation V5.

## Deviations while writing the specs

Recorded 2026-12-09, when the specs were written test-first:

- **Went-through copy.** The implementation plan gives no text for the "your decision went through" alert after a lost answer; `manualReviewCopy.wentThrough` was the pattern `/went through\.$/` (Ticket 34's is "Your confirmation went through."). T3 replaced it with the exact `messages/` string "Your decision went through." (2026-12-09).
- **Version check.** `expectStaffOrderDetail` takes `DetailExpectation` `{id?, placedAt?, review?, version?}`. The Ticket 37 specs pass `version: orderVersion(tn)` (SQL `orders.version`); without it the version is derived as confirmations plus review decisions (a rejection's cancellation adds nothing), so Ticket 34 callers keep working unchanged.
- **Status lists.** Section 13 asks to split the item status list from the queue filters. `staffOrderStatuses` keeps its name as the item and detail list (now with `CANCELLED`, so `guestOrdersSupport.ts` needs no edit), and the new `queueStatusFilters` (`PLACED`, `CONFIRMED`) and `queueFilters` (`PLACED`, `REVIEW`, `CONFIRMED`, `ALL`) are the queue's; `?status=CANCELLED` stays invalid.
- **Money check.** "No money moved" is `moneyFingerprint(tn)`: the accepted Order values plus the row counts of whichever money tables exist in the run schema, compared before and after, instead of a fixed table list.
- **Customer views.** `guestTrackingSupport.expectTrackedView` checks the chip with the stored status (`customerStatusText`, new in `orderHistorySupport.ts`) instead of a fixed "Placed".
- **Helper names.** Besides the plan's `flaggedOrder`, `mixedOrder` and `plainOrder`, the fixtures are `seedReviewProducts` (one flagged and one plain Product), `accountReviewOrder` and `guestReviewOrder`; each Order fixture returns `{trackingNumber, orderId, placedAt}` (guest also `password`). `checkedTrackingNumber` and `orderIdSql` are now exported from `staffOrdersSupport.ts`.
- **Reason privacy.** `reviewRows` returns the stored reason's length, never its text, so a failing SQL comparison cannot print a reason.
- **E2E-37-01 button emphasis.** Step 3's "**Approve** secondary; **Confirm order** primary" is not asserted in the browser: Ticket 34's specs assert no button styling, so no helper reads a primary or secondary variant. U-F3 (`ManualReviewSection.test.tsx`, D18) owns it; the spec checks both buttons are offered and records both contexts (`recordPage`).
- **E2E-37-30 step 6.** A Customer is refused through the API (`403`) and, signed in, is sent from both staff Order pages to `/account` (Ticket 34's `expectTurnedAway` behaviour).
- **Unit command.** `guestOrdersSupport.test.ts` changed (a negative fixture), so it joins the unit command in section 16.
- The SQL-reader unit rows need `TEST_DB_HOST`/`TEST_DB_PORT` set; `psql` itself is mocked.

## Verification

Record each run here with revision, date, commands and counts per file and browser. Keep environment blocks separate from failures.

**Test-first authoring check, 2026-12-09, `4271b1c` plus uncommitted test files.** No browser spec and no N-37-01 has run against a server yet (they must fail until the feature exists); no server was started and no database touched.

| Command (from `frontend`) | Result |
| --- | --- |
| `npx tsc --noEmit` | clean |
| `npx eslint tests --max-warnings 0` | clean |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npx vitest run --project unit tests/manualReviewSupport.test.ts tests/staffOrdersSupport.test.ts tests/orderHistorySupport.test.ts tests/guestOrdersSupport.test.ts tests/guestTrackingSupport.test.ts` | 5 files, 108 passed (18, 34, 20, 15, 21) |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npx vitest run --project unit` | 103 files, 2537 passed |
| `npx playwright test --list --grep @t37` | 32 tests in 6 files (16 cases × Chrome and Edge; API-37-01–03 skip on Edge and E2E-37-30 without `MEDI_WISH_DEMO_DIR` at run time) |

**Branch verification, 2026-12-09, `ticket-37-manual-review` at `6029c9b` (base `dev` `e17b0fc`), PostgreSQL 18 on 55433, fresh `medi-wish.jar`.**

| Check | Result |
| --- | --- |
| Backend focused ITs (`ManualReview*IT`, `StaffOrderIT`, `StaffOrderAccessIT`, `StaffOrderPerformanceIT`, `ConcurrentDiscountIT`, the four migration ITs, `GuestPasswordEmailIT`, `GuestPasswordRegenerationIT`, `GuestPasswordEmailRegressionIT`, `OrderHistoryIT`, `GuestOrderTrackingIT`, `GuestOrderSearchIT`) | 118 run, 0 failures, 0 errors (`aa0aa84`); after the round-2 test additions `ManualReviewSecurityIT`, `ManualReviewNotificationIT`, `ManualReviewPerformanceIT` 12 run, 0 failures (`4dbf836`). The first run's 6 failures were test expectations (guest lookup answers `204`; `order_reviews` in the upgrade table set) and one seed selection that could pick real Orders |
| Backend unit tests (`StaffOrder*Test`, `ReviewStateTest`, `ChannelRuleTest`, `OrderMessagesTest`, `NotificationWorkerTest`, `ManualReviewTestApiTest`, `StaffOrderRequestsTest`) | all passed |
| `npm run verify` | lint, typecheck, 104 files / 2631 unit tests, build: passed |
| `npx playwright test --grep @t37` (Chrome, Edge) | 27 passed, 5 skipped (API-37-01–03 on Edge; E2E-37-30 without `MEDI_WISH_DEMO_DIR`). Run 1 failed E2E-37-14 twice: the test reloaded while the page's token refresh was in flight, so the consumed refresh token was replayed and the session revoked by design; the test now waits for the detail read before reloading |
| `npx playwright test --grep "@t34\|@t33\|@t30\|@t45\|@t44"` | 137 passed, 11 skipped, 4 failed: E2E-34-05 counted Ticket 37's Approve as a "later-ticket control" (check narrowed in `6029c9b`), E2E-34-10 timed out on admin pages in the long run. Rerun of both: 4 passed |
| N-37-01 and `npm run probe` under `startTestApi` | 2 passed; `{"liveness":"up","readiness":"up"}` |
| In-app browser walk-through (synthetic data, test API and `next start` on 3115) | Review tab lists only the flagged Orders, oldest first; detail keeps **Confirm order** primary with Approve and Reject order secondary in the Manual review card; Approve dialog → "Order approved.", chip Approved, card gone; empty reason → "Enter the reason.", counter n/500; reject → chips Cancelled and Rejected, Confirm order gone, History Rejected (reason on the next line) then Cancelled; the guest's `/track/order` shows only "Cancelled", no reason; 375 px: no page overflow, dialog fits, focus starts in the reason field, Escape closes and returns focus to Reject order |

**Post-merge sanity on `dev` (2026-12-09, merge `94591ea`, jar rebuilt in the main checkout with `mvnw -o -q -DskipTests package`, SHA-256 `a7c6cf8ba1d67aab68849cf802ccad2f1d9ff635ab8a4650644018364965d1b2`).** `npx playwright test --grep "E2E-37-20"`: 2 passed (Chrome, Edge; 1.5 min). With an API started through `startTestApi` (throwaway 55433 schema, `MEDI_WISH_API_URL` set): the manualReview Node test (now `tests/staffOrders.integration.test.ts`) 2 passed (N-37-01 and its harness half, ran, not skipped); `npm run probe` `{"liveness":"up","readiness":"up"}`. The API was stopped and its role, schema and folders removed. No other suite ran after the merge.

Ticket 67 moved a backend test named above: `ManualReviewTestApiTest` has its money-table check in `IntegrationHelperGuardTest`; the rest was removed, as a helper mistake fails the integration tests that use it.
