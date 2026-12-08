# Ticket 34 E2E test plan

Review placed Orders and confirm preparation, branch `ticket-34-staff-order-review` cut from `dev` at `ac826ca` (Tickets 08, 25, 26 and 33 merged). **Status: plan drafted on 2026-12-08 and aligned the same day with the implementation plan (§4, §4.4 including the `415` content-type answer, §7, §8.4 and the 2026-12-08 owner answers; review round 3 of the plan applied: one `409 STALE_UPDATE`, restart owner). The specs, `staffOrdersSupport.ts`, its unit test and N-34-01 were written test-first on 2026-12-08 (see Deviations); the browser specs and N-34-01 fail until the feature exists and have not been run against a server.**

Sources: story `34-staff-orders.md` (AC1–AC6, U1, I1, R1, the required-test table and the cumulative checkpoint), sub-tickets 34.T1–T8, `TESTING.md` and `WORKFLOW.md` (ticket-drafts folder), `spec.md`, `CONTEXT.md` (Admin, Moderator, Manual Order Review), `ORDER-LIFECYCLE.md` (fulfillment states, manual review gate), `DECISIONS.md` (S6 one role with inherited permissions, R2 password-only staff sign-in, Q27, Q37), `ACCEPTANCE-CASES.md` (Moderator boundaries), the Ticket 26 plan §2.4 (later notification events) and the staff designs `staff-orders.html` and `staff-order-detail.html`.

## Contract source

The implementation plan `34-implementation-plan.md` (ticket-drafts folder) is the contract; on any conflict it wins and this page is updated. Its §8.4 and the owner answers of 2026-12-08 (§13) settle the items below.

| Item | Contract (plan section) |
| --- | --- |
| Pages | Queue `/staff/orders`, detail `/staff/orders/{orderId}` (lower-case Order UUID), reached from an **Orders** link, first on `/staff` (§7.1) |
| API | `GET /api/staff/orders?status=&page=`, `GET /api/staff/orders/{orderId}`, `POST /api/staff/orders/{orderId}/confirm`, all `hasRole("MODERATOR")` and `no-store` (§4.1, D1). A Tracking Number never travels in a URL |
| Queue | Size 20; only the query keys `status` (`PLACED`, `CONFIRMED`, absent = All) and `page`. Placed sorts oldest first (`placedAt ASC, id ASC`), Confirmed and All newest first. Tab and page live in component state, so a reload returns to Placed page 0 with no query in the page URL (§4.2, D10, D16) |
| Item and detail | Item keys `id`, `trackingNumber`, `placedAt`, `orderType`, `status`, `review`, `paymentMethod`, `total`; detail keys as §4.3. Admin and Moderator get the same projection (D3, OQ3) |
| Confirm | Body exactly `{"version": n}`. Stale version, lost race, retried confirm or current version but not `PLACED` → `409 STALE_UPDATE`; success returns the Confirmed detail (§4.4, §4.5, D6, D7) |
| Confirmation step | Native `<dialog>` "Confirm this order?" stating the supply and payment-arrangement check, **Confirm order** and **Cancel**; no checkbox or note (§7.3, OQ2) |
| Notification | `ORDER_CONFIRMED`, **email only** (no SMS). The confirm transaction writes the outbox row only for an account Order whose user has an email at confirm time; a guest Order or an account without an email gets no event, no delivery and no capture. Email subject "Your Medi Wish order {0} is confirmed" (§13 owner answers; lead decision 2026-12-08) |
| Copy | Tabs "Placed", "Confirmed", "All"; review "Review pending" / "Not needed"; payment "Cash on Delivery · not collected"; success live region "Order confirmed."; after any `409` the dialog closes, the detail reloads and a neutral alert `staffOrders.stale` reads "This order changed after you opened it. The latest version is shown."; after a network failure or invalid response (a lost answer) the detail reloads and, when it is Confirmed by the signed-in user, the alert is `staffOrders.confirmWentThrough` "Your confirmation went through."; load failure alert with **Try again**, which reloads the detail and never re-sends the confirm (the staff member presses **Confirm order** again). There is no Refresh control. The Customer side shows status text only (§7.2, §7.3, OQ4) |

Accepted behavior:
- Admin and Moderator (and so Admin through inheritance, S6) see every placed Order, guest and account; Customer, DeliveryPerson, guests and anonymous callers do not.
- Confirm moves `Placed → Confirmed` only, after the staff member's manual supply and payment-arrangement check. COD stays uncollected; nothing records a collection.
- Status, the status-change audit row and (for an account Order with an email) the notification intent commit in one transaction. A stale or competing confirm changes nothing. The accepted lines, prices, totals and delivery snapshot never change.
- Fulfillment status, Manual Order Review state and payment state are separate. An Order with a `requireValidation` line stays review-pending after confirmation, for later dispatch gating (Ticket 37, 40).
- A Moderator gets only order-level contact and content: no address book, no full profile, no combined registered-account history, no pricing or user administration (CONTEXT Moderator, Q27, Q37).

## Environment and ports

As for [Ticket 25](ticket-25-e2e.md#environment) and [Ticket 26](ticket-26-e2e.md#environment): native Windows, PostgreSQL 18 UTF-8 test cluster **55433**, the jar started by [`testApi.ts`](tests/browser/testApi.ts.md) on a run-owned role and schema with the `capture` notification provider.

- **Ports.** The test API uses **18115** and the site **3115** (outage sites 3116–3118). Other worktrees share them; a parallel session owns Ticket 30. If either port is busy, do not wait and never stop the other process: set `$env:MEDI_WISH_TEST_PORT_SHIFT='100'` (any free offset 1–1000) for the run only. Nothing is edited, so nothing needs reverting before a commit; unset the variable afterwards and before unit runs (`storefrontSupport.test.ts` expects 3115).
- Access tokens last 10 s, so every staff case crosses a token refresh and every poll signs in again inside its loop.
- Never run `npm run verify` and Playwright together (both build `.next`). Never run Maven while an API started from the jar runs. An API started by hand needs `APP_CHECKOUT_DELIVERY_FEE='17.25'` and the three `APP_NOTIFICATIONS_*` settings.

## Test data and isolation

- All data is synthetic and created per test: Products, Customers, recipients, staff. Staff are registered through the API and given their single role in SQL (`grantRole`), then sign in with the password only (Ticket 62 removed staff MFA) and land on `/staff`.
- **The staff queue is global.** One schema serves the whole serial run (`workers: 1`), so earlier tests' Orders are in the queue. No case asserts an absolute count or a fixed row position. Each case names its own Orders by Tracking Number and finds them through the API (`findInQueue` walks pages until `totalItems`), then compares the UI with an API page read immediately before, with no other writer running. Placed sorts oldest first, so a new Order sits on the last Placed pages: the UI finds a row with `queueUi.showRow(trackingNumber, status)`, which takes `findInQueue`'s page index and presses **Next** until the row shows (as `showCategory` in `catalogSupport.ts`). No case relies on page 1 of any tab for its own Orders.
- Pagination needs more than one page: case 03 tops the Placed tab up with API guest Orders until `totalItems` exceeds one page, and records how many it added.
- Database checks scope by Tracking Number (`storedOrders`, `notificationRowCounts`, new per-Order audit, version and event readers), never by table totals. Immutability compares `orderSnapshot` with `status` (and the version column) set aside; `orderRowFingerprint` is never used, because it counts outbox rows that Ticket 26 processes.
- **Capture baselines.** A capture-folder file list is taken only after every fixture Order's `ORDER_PLACED` deliveries are `SENT` (`awaitDeliveryState` filtered to `ORDER_PLACED`), because the placement SMS and email hold the Tracking Number and arrive asynchronously. A confirmation email is matched by exact subject equality with "Your Medi Wish order {Tracking Number} is confirmed"; the placement subject "Your Medi Wish order {Tracking Number}" is a prefix of it.
- Ticket 26's worker updates `notification_deliveries` asynchronously; `tableFingerprints` already leaves it out. Read-only checks also leave out the session tables and `outbox_events`.
- Role changes made by a case (11) are undone in `finally`, as Ticket 33 restores account states.

## Fixtures and helpers

**Reused, not copied:**
- Staff and sessions: `registerThroughApi`, `signIn`, `signInStaff`, `signedInModerator`, `signedInAdmin`, `signedInSuperAdmin` (`support.ts`); `staffContext(browser, role)`, `test` (`actors`, `api`), `activeProduct`, `medicineDraft` (`requireValidation: true` for a flagged Product), `createCategory`, `updateProduct`, `priceProduct`, `tabTo`, `expectApiError` (`catalogSupport.ts`); `ApiSession`, `apiStaff`, `apiCustomer`, `apiSuperAdmin`, `changeRole`, `findUser`, `expectError`, `storedRoles` (`apiSession.ts`); `grantRole`, `removeRole`, `tableFingerprints`, `apiLogPath`, `psql`, `accessTokenLifetimeMs` (`testApi.ts`).
- Orders: `placeAccountOrderThroughApi`, `placeGuestOrderThroughApi`, `orderIdOf`, `storedOrders`, `syntheticRecipient`, `fillRecipient`, `checkoutUi`, `openCheckoutByLink`, `loseCheckoutAnswer`, `isPlacementRequest`, `expectPlacementResponse`, `secretForms`, `trackingNumberPattern` (`checkoutSupport.ts`); `seedCartProduct`, `cartApi`, `expectTargets`, `horizontalOverflow` (`cartSupport.ts`).
- History: `orderSnapshot`, `historyApi`, `historyUi`, `detailUi`, `expectSameNotFound`, `forbiddenOrderKeys`, `holdsAny` (`orderHistorySupport.ts`).
- Notifications: `notificationStatus`, `notificationStatusBody`, `awaitDeliveryState`, `capturedMessages`, `parseCapturedMessage`, `notificationRowCounts` (`notificationStatus.ts`).
- Network and privacy: `holdNext`, `loseFirstResponse`, `recordPage`, `storedText` (`accountRecoverySupport.ts`); `ProfileApi` (an `email: null` update clears the email, as `profileApi.spec.ts`), `setAccountState`, `syntheticMobile`, `urlScanText`, `encodedForms`, `accentColour` (`profileSupport.ts`); `AddressApi`, `syntheticAddress` (`addressSupport.ts`); `profileAccessRowIds`, `profileDetailFields` (`adminProfileSupport.ts`); `completeLogLines`, `hasStatusLog` (`storefrontSupport.ts`).

**New, `tests/browser/staffOrdersSupport.ts`** (not a spec; *names to align*), unit-tested by `tests/staffOrdersSupport.test.ts`:
- Contract constants from the plan: routes, page size, status and filter values, copy, exact key sets of the queue page, item and detail, and `forbiddenStaffOrderKeys` (Ticket 33's `forbiddenOrderKeys` without `genericName`, which plan §4.3 returns to staff, plus profile keys: `email`, `addresses`, `dateOfBirth`, `customerUserId`, guest verifier and binding fields). A `staffOrdersSupport.test.ts` unit row checks that the plan's §4.3 example detail passes `expectStaffOrderDetail`.
- `expectQueuePage(body, { page, status })` and `expectStaffOrderDetail(body, stored)`: pure checks of exact keys, money strings, `Z` instants, the sort order with its tie-break and, for a filtered page, the status of every item.
- `staffOrdersApi(session: ApiSession)`: `queue(query)`, `detail(orderId)`, `confirm(orderId, version)` and `raw(method, path, body?, headers?)` for malformed input. `findInQueue(session, trackingNumber, status)` walks pages and returns the item and its page index.
- SQL readers scoped by Tracking Number: `statusEvents(trackingNumber)` (the audit rows: from, to, actor username, time, Order version), `orderVersion(trackingNumber)` (the `orders.version` column) and `orderEventCounts(trackingNumber)` (outbox rows by event type). Unit rows cover their SQL text and parsing as for `storedOrders`.
- Page objects `queueUi(page)` (tabs, table, `row(trackingNumber)`, `showRow(trackingNumber, status)`, status/review/payment cells, pager, alert, **Try again**) and `staffDetailUi(page)` (status, review and type chips, lines, Delivery, Total, the Delivery details, Payment and History disclosures, **Confirm order**, the dialog, the success live region, the stale alert, the failure alert with **Try again**, the not-found view).
- Matchers `isQueueRequest`, `isStaffDetailRequest`, `isConfirmRequest` (`RequestMatch`) for `holdNext` and `loseFirstResponse`.

**Edits to existing helpers** (with their unit rows): `awaitDeliveryState` gains an optional event type, because today it returns the first delivery of a channel across all events (the `ORDER_PLACED` one); `expectHistoryPage`/`expectOrderDetail` and the Ticket 33 `HistoryItem` types accept `CONFIRMED` (see cross-story 33).

**Positive control.** Every case asserts something that only holds once the feature exists: a rendered queue row, a `200` detail holding the expected Order, a Confirmed status after reload. A `401`, `403`, `404` or a missing element alone never passes, and every refusal is paired with an accepted read or command in the same test.

## Tags

Each test gets `@t34` and exactly one task tag (`@t34-T5`, `@t34-T6`, `@t34-T7` or `@t34-T8`), plus `@smoke` on 20 and `@regression` on the R1 case 10. Also `@security`, `@outage`, `@recovery`, `@a11y`, `@compat` where listed. Cross-story tags: `@cross-03-34` (sign-out and expiry), `@cross-08-34` (roles), `@cross-12-34` (address book), `@cross-13-34` (full profiles), `@cross-14-34` (catalog edits), `@cross-25-34` (Orders from checkout), `@cross-26-34` (notifications), `@cross-33-34` (Customer history).

## Coverage

| AC | Browser cases | Unit / backend IT (owned by the plan) |
| --- | --- | --- |
| AC1 paginated status-filtered queue; order-level details; no full profile for Moderators | 01, 03, 04, 10, 20 | U1 role projections; backend queue IT |
| AC2 confirm from Placed only; manual check; COD uncollected | 01, 05, 12, 20 | U1 transition table |
| AC3 atomic status, audit and intent; stale edits refused; immutable snapshots | 02, 05, 12, 13, 16 | U1 version check and event creation; I1 backend race and rollback |
| AC4 payment, review and fulfillment separate; review stays pending | 05 | U1 projections |
| AC5 browser and real API | 01, 02, 20; N-34-01; demo 30 | |
| AC6 unit, integration, contract, regression, sanity, nonfunctional | every case; existing-spec reruns | U1, client units |

| Required test | Cases |
| --- | --- |
| I1 two staff confirm conflicting versions; one transition, audit, notification | 02 (browser race on a guest Order, API race on an account Order with the eventual confirmation email), 06 (no-email account), 13 |
| Contract + acceptance, one important failure with reload | 01 (reload persistence), 04; 12 (not-found with reload), 15 (load failure, **Try again**, reload) |
| R1 Moderator: no address book, pricing or user administration | 10 |
| Sanity/smoke | 20, N-34-01, `npm run probe` (see Sanity) |
| Security/privacy | 04, 10, 11, 12, 14 |
| Concurrency/recovery | 02, 13, 15, 16 |
| Migration/data integrity | Backend only (empty and upgrade from `026`); the browser cases run on the migrated schema |
| Performance/resources | Backend statement-count test; 04 checks size 20 and at most 20 items; 20 records duration without asserting it |
| Accessibility/compatibility | 21; Chrome and Edge for every case except API-only 06 |
| UAT | 30 |

| Task | Spec (*names to align*) | Cases | Count |
| --- | --- | --- | --- |
| T5 integration and contract | `staffOrdersPages.spec.ts`, `staffOrdersApi.spec.ts` | 01, 02, 03, 04, 05, 06 | 6 |
| T6 regression, security, recovery | `staffOrdersRegression.spec.ts` | 10, 11, 12, 13, 14, 15, 16 | 7 |
| T7 sanity, accessibility, layout | `staffOrdersSmoke.spec.ts`, `staffOrdersA11y.spec.ts` | 20, 21 | 2 |
| T8 demonstration | `staffOrdersDemo.spec.ts` (opt-in) | 30 | 1 |

16 tests per browser; ordinary runs execute 15 on Chrome and 14 on Edge (the demo is opt-in, 06 skips itself on Edge). T1–T4 have no browser gate; 04 may first run green at T4. Unused ids (07–09, 17–19, 22–29) are not reused.

## Browser cases

### T5: integration and contract

#### E2E-34-01 A Moderator confirms a checkout Order; it persists and the Customer sees it
**AC:** AC1, AC2, AC5. **Tags:** `@t34`, `@t34-T5`, `@cross-25-34`, `@cross-33-34`.

**Given:** plain-price Product P; Customer K with an email, signed in in context 1; Moderator M in context 2 (`staffContext`); `recordPage` on both pages.

**Steps:**
1. K checks out P × 2 in the browser with a typed recipient R (account Order A).
2. M follows **Orders** from `/staff` (Placed is the default tab), shows A's row with `showRow(A, 'PLACED')` and opens it.
3. M presses **Confirm order**, reads the dialog that states the manual supply and payment-arrangement check, and presses its **Confirm order**.
4. M reloads the detail, returns to the queue and switches between Placed and Confirmed.
5. K opens **My orders** and A's details.

**Assert:**
- A's row shows the Tracking Number, the placement time in Asia/Dhaka, type Account, status "Placed", review "Not needed", payment Cash on Delivery and the stored `originalTotal`.
- The detail shows the stored lines (name, sale unit, quantity, accepted unit price, line total), Delivery equal to `illustrativeDeliveryFee`, Total, R's recipient, mobile, address and city, and a "Placed · {time}" history entry.
- After the submit, without a reload: the dialog is closed, "Order confirmed." is announced, status "Confirmed", no Confirm control, a History entry "Confirmed · {time} · {M's username}". The reload shows the same; the API detail is `CONFIRMED`.
- Database: status `CONFIRMED`; `statusEvents(A)` holds exactly one `PLACED → CONFIRMED` row by M; `orderEventCounts(A)` holds one `ORDER_PLACED` and one `ORDER_CONFIRMED` (K has an email); `orderSnapshot([A])` without status is unchanged; no collection is recorded and the payment field is unchanged.
- `findInQueue` no longer finds A under Placed; `showRow(A, 'CONFIRMED')` shows it under Confirmed.
- K's list and details show "Confirmed" after `200` answers; no response, DOM text or URL recorded on K's page holds M's username.

#### E2E-34-02 I1: two staff confirm the same Order; one transition, one audit row, one notification
**AC:** AC3. **Tags:** `@t34`, `@t34-T5`, `@cross-08-34`, `@cross-26-34`.

**Given:** guest Order G (`placeGuestOrderThroughApi`; G's password kept in test memory); account Order H for Customer K with an email (`placeAccountOrderThroughApi`); G's and H's `ORDER_PLACED` deliveries all `SENT`, then the capture folder's file list (before step 1); Admin and Moderator each signed in in their own browser context, both with G's detail open at the same version; an Admin and a Moderator `ApiSession` that both read H's version.

**Steps:**
1. Browser: the Admin confirms G through the page; then the Moderator, still on the stale page, presses **Confirm order** and confirms in the dialog.
2. API: both sessions send confirm for H with the same version at once (`Promise.all`).
3. Poll the notification status of H as the Moderator (`awaitDeliveryState` filtered to `ORDER_CONFIRMED`) until its EMAIL delivery is `SENT`.

**Assert:**
- Step 1: the Admin's page shows Confirmed. The Moderator's confirm answers `409 STALE_UPDATE`; the dialog closes, the detail reloads by itself (a detail GET follows the confirm POST) and shows the neutral `staffOrders.stale` alert, no success message, Confirmed by the Admin in History and no Confirm control.
- Step 2: exactly one `200` and one `409 STALE_UPDATE` with the bounded envelope, `no-store` and `X-Request-ID`; the winner is not assumed.
- For G and H each: status `CONFIRMED`; `orderVersion` advanced exactly once; one audit row naming the winner; `ORDER_PLACED` still one; `orderSnapshot` without status unchanged.
- H: exactly one `ORDER_CONFIRMED` outbox event with exactly one delivery, EMAIL to K's email, `attempts` 1, no SMS; exactly one new capture file has the subject exactly "Your Medi Wish order {H} is confirmed".
- G (guest): no `ORDER_CONFIRMED` outbox row; G's notification status lists `ORDER_PLACED` only; no new capture file holds G's Tracking Number. No capture file, table or log line holds a form of G's password (`secretForms`). No exactly-once claim beyond the stable dedupe key.

#### E2E-34-03 Queue pages and status filters
**AC:** AC1. **Tags:** `@t34`, `@t34-T5`, `@cross-25-34`.

**Given:** the Placed tab holds more than one page (topped up with API guest Orders); one of this test's Orders confirmed through the API; Moderator M signed in.

**Steps:** open the queue on Placed; read the API page first; press **Next**, then **Previous**; switch to Confirmed and to All; reload.

**Assert:**
- Each UI page lists the API page's Tracking Numbers in the same order, with no overlap between pages; the range text matches `totalItems`; **Previous** is disabled on page 1 and **Next** on the last; after a page turn, focus stays on the pager (as `usePagerFocus`).
- Every Placed row reads "Placed"; `findInQueue` misses the confirmed Order under Placed and finds it under Confirmed and All, and `showRow` shows it there; a still-placed Order of this test is found the same way under Placed and All.
- The queue requests carry only the keys `status` (`PLACED`, `CONFIRMED`, or absent for All) and `page`; the page URL never holds a query. After a reload the page is back on Placed page 0 (tab and page are component state).

#### E2E-34-04 API contract, bounds, projections and read-only reads
**AC:** AC1, AC3. **Tags:** `@t34`, `@t34-T5`, `@security`.

**Given:** guest Order G; account Order A for Customer K (with an email); Admin and Moderator `ApiSession`s.

**Assert:**
- Queue and detail pass `expectQueuePage` and `expectStaffOrderDetail` with exact key sets and no `forbiddenStaffOrderKeys`; `no-store`, `X-Request-ID`, no `Set-Cookie`. A queue item holds no line or delivery data unless the plan lists it.
- The Admin and Moderator detail bodies are identical (one projection, OQ3).
- Every queue page has `size` 20 and at most 20 items. An unknown status value (including lower-case `placed`), a negative or non-numeric page, a `size` key and an unknown or repeated query key answer `400 INVALID_REQUEST` echoing nothing; a page past the end answers `200` with `items: []` and the real `totalItems`.
- A random UUID, an upper-case form of a real id and `not-a-uuid` answer identical `404 NOT_FOUND` (`expectSameNotFound`).
- Confirm with an empty body, a missing, string, negative or fractional version, an extra key, or a body over the staff command limit answers `400 INVALID_REQUEST` (§4.4; the limit filter answers `400`); a non-JSON content type answers `415 INVALID_REQUEST` (§4.4); afterwards `orderSnapshot([G])`, G's status (`PLACED`), `orderVersion(G)` and `statusEvents(G)` are unchanged.
- `tableFingerprints` (without the session tables, `outbox_events` and `notification_deliveries`) is unchanged across a batch of queue and detail reads taken right after `ApiSession.refresh()`.

#### E2E-34-05 Status, review and payment stay separate; snapshots stay accepted
**AC:** AC2, AC3, AC4. **Tags:** `@t34`, `@t34-T5`, `@cross-14-34`, `@cross-25-34`.

**Given:** flagged Product F (`requireValidation: true`) and plain Product P; account Order A1 with F and P; guest Order G1 with P only; Moderator M.

**Steps:** M shows both rows (`showRow`, Placed) and opens both details; M confirms both; an Admin then renames and reprices F through the catalog API; M reopens A1 and shows its row under Confirmed.

**Assert:**
- Queue rows: A1 reads review "Review pending" beside status "Placed"; G1 reads "Not needed". A1's detail shows the "Review pending" chip and "Requires review" on F's line; G1's detail shows no "Review pending" chip. The API answers `review: "PENDING"` for A1 and `"NOT_REQUIRED"` for G1.
- After confirmation A1 is "Confirmed" and still shows "Review pending" (row and detail chip); the API still answers `review: "PENDING"`. Confirm never asks for or records a review approval.
- Both show "Cash on Delivery · not collected" in the detail's Payment disclosure before and after; the API exposes `status`, `review` and `payment` (`{method: "COD", state: "NOT_COLLECTED"}`) as separate fields.
- No dispatch, ready-for-delivery, assignment, cancellation or revision control is offered (Tickets 37–43).
- A1's lines keep F's accepted name and unit price after the catalog edit; `orderSnapshot([A1, G1])` without status is unchanged.

#### E2E-34-06 Confirmation message channels and content
**AC:** AC3. **Tags:** `@t34`, `@t34-T5`, `@cross-26-34`. Chrome only, as E2E-26-01 (API and capture files only).

**Given:** account Order A for Customer K with an email; Customer J who cleared the email through the profile API (`email: null`, as `profileApi.spec.ts`) before placing account Order J1; a Moderator `ApiSession`; A's and J1's `ORDER_PLACED` deliveries all `SENT` (A: SMS and email; J1: SMS), then the capture folder's file list.

**Steps:** confirm A and J1 through the API; wait (`awaitDeliveryState` filtered to `ORDER_CONFIRMED`) for A's confirmation EMAIL to reach `SENT`.

**Assert:**
- A: the `ORDER_CONFIRMED` event has exactly one delivery, EMAIL to K's email, `attempts` 1, and no SMS; exactly one new capture file belongs to it, an EMAIL whose subject equals "Your Medi Wish order {A} is confirmed", English, holding A's Tracking Number and no staff name; no new SMS capture holds A's Tracking Number; `notificationRowCounts(A)` is 2 events and 3 deliveries (placement SMS and email, confirmation email).
- J1 (account without an email): status `CONFIRMED` with one audit row, but no `ORDER_CONFIRMED` outbox row; the notification status lists `ORDER_PLACED` only; `notificationRowCounts(J1)` is 1 event and 1 delivery; no new capture file holds J1's Tracking Number.
- K reading the notification status still gets `403 ACCESS_DENIED`.

### T6: regression, security and recovery

#### E2E-34-10 R1: a Moderator sees no address book or full profile and gains no pricing or user administration
**AC:** AC1. **Tags:** `@t34`, `@t34-T6`, `@regression`, `@security`, `@cross-08-34`, `@cross-12-34`, `@cross-13-34`.

**Given:** Customer K with an email, a full name and three saved addresses S1 (default), S2, S3 (`AddressApi`), where S1's recipient name and mobile differ from K's profile full name and mobile (so the control does not mask a profile leak); account Order A delivered to S1; Moderator M in the browser and as an `ApiSession`; the `profileAccessRowIds(K)` baseline; Product P with its price.

**Steps:**
1. M browses the queue and A's detail, opening every disclosure, and reads both through the API.
2. M opens `/admin/users`, `/admin/users/<K id>` and `/staff/discounts`.
3. Through the API M searches users, reads K's full profile, changes P's price (as E2E-X-01), creates a Discount and changes a role.

**Assert:**
- Control: A's detail shows S1's recipient, mobile, address and city.
- No body, DOM text or URL of M's holds S2's or S3's values, K's email or any other profile value; no key from `profileDetailFields` beyond the Order snapshot appears; M's page offers no link to a full profile or to K's other Orders.
- `profileAccessRowIds(K)` is unchanged (no Ticket 13 access was recorded).
- `/staff` shows M the **Orders** link and neither **Users and roles** nor **Discounts**; the admin pages show the access-denied state with no user data (as E2E-08-31), and `/staff/discounts` shows the permission alert with no table (as E2E-16-09).
- Step 3 answers `403 ACCESS_DENIED` each time; P's price, the Discounts and `storedRoles` are unchanged.

#### E2E-34-11 Wrong actors, signed-out callers and a revoked staff session
**AC:** AC1, AC2. **Tags:** `@t34`, `@t34-T6`, `@security`, `@cross-03-34`, `@cross-08-34`.

**Given:** Order A placed by Customer C; a DeliveryPerson D; Moderator M; the Super Admin. M's role is restored in `finally`.

**Steps:**
1. Signed out, open the queue and A's detail URL; through the API read both and confirm A with no token and with a malformed Bearer.
2. As C and as D, in the browser and through the API, read the queue, read A and confirm A.
3. M opens A's detail; the Super Admin demotes M to Customer (`changeRole`); M presses Confirm.
4. M is made Moderator again and signs in; M confirms A.

**Assert:**
- Step 1 lands on `/sign-in` with no queue request; the API answers `401 AUTHENTICATION_REQUIRED`, `no-store`, envelope keys only.
- Step 2: in the browser C and D land on `/account` (`useSessionRedirect('staff')`, as `staffRoles.spec.ts` for a DeliveryPerson) with no `/api/staff/orders` request and no Order data; the API answers `403 ACCESS_DENIED`; C cannot confirm C's own Order.
- Step 3 answers `401 AUTHENTICATION_REQUIRED`, not `403`: Ticket 08's role change revokes all the user's sessions (`ROLE_CHANGED`). The page goes to `/sign-in` with the expiry status, and A stays `PLACED` with no audit row or event.
- Step 4 confirms once: one audit row by M.

#### E2E-34-12 Already confirmed and unknown Orders
**AC:** AC2, AC3. **Tags:** `@t34`, `@t34-T6`, `@security`.

**Given:** Order A confirmed through the API; Customer L with a placed account Order B, then set to `CLOSURE_REQUESTED` (`setAccountState`, restored in `finally`); Moderator M.

**Steps:** M opens A's detail fresh; through the API M confirms A again with its current version; M shows B's row and confirms B; M opens `/staff/orders/<random UUID>` and `/staff/orders/not-a-uuid`, reloading each.

**Assert:**
- The fresh page offers no Confirm control.
- The repeat confirm answers `409 STALE_UPDATE`; audit and event counts are unchanged.
- B is listed under Placed and confirms with `200` while L's account is closing (§4.5: closure is not consulted).
- The random UUID shows the not-found view after a `404`, before and after the reload; `not-a-uuid` shows the same not-found view before and after the reload.

#### E2E-34-13 Double submit and a lost confirm answer
**AC:** AC3. **Tags:** `@t34`, `@t34-T6`, `@recovery`, `@cross-26-34`.

**Given:** guest Orders B, C and E, placed; Moderator M.

**Steps:**
1. For B, `holdNext(page, isConfirmRequest)`; M double-clicks the dialog's **Confirm order**, then the hold is released with `release()`.
2. For C, `loseFirstResponse(page, isConfirmRequest)`: the server commits, the browser sees a failure.
3. For E, `holdNext(page, isConfirmRequest)` released with `fail` before the request reaches the server; M presses **Try again** (it reloads the detail only), then **Confirm order** and the dialog's **Confirm order** again.

**Assert:**
- Step 1: while held, the dialog's **Confirm order** is disabled and exactly one confirm request is recorded; after `release()` B ends Confirmed.
- Step 2 sends exactly one confirm POST, then the dialog closes and one detail GET reloads the page: it shows Confirmed and the `staffOrders.confirmWentThrough` alert; no **Try again** is offered and no second confirm is sent (§7.3 uncertain outcome).
- Step 3: the dialog closes, the reload still shows Placed with the failure alert and **Try again**; **Try again** sends one detail GET and no confirm POST; E is still `PLACED` in the database; the second confirm succeeds once.
- B, C and E each have exactly one audit row and, as guest Orders, no `ORDER_CONFIRMED` outbox row.

#### E2E-34-14 Private data stays out of URLs, titles, storage, console and logs
**AC:** AC1. **Tags:** `@t34`, `@t34-T6`, `@security`.

**Given:** the byte offset of `test-api.log`; `recordPage`; account Order A of Customer K (with an email) and guest Order G, both with typed recipients; Moderator M.

**Steps:** browse the queue, open both details and disclosures, confirm A, reload, sign out and keep the sign-out's `X-Request-ID`.

**Assert:**
- Tracking Numbers, recipient names, mobiles, addresses, product names and K's email (each in `encodedForms`) appear in no recorded URL, document title, `storedText` or console message; an Order id appears in a URL only as the `{orderId}` segment of `/staff/orders/{orderId}`, `/api/staff/orders/{orderId}` or `/api/staff/orders/{orderId}/confirm`, never in a query.
- Staff pages and API answers are `no-store` (as E2E-08-39).
- API log: poll for the sign-out's correlated status line, then scan complete lines after the offset: none of those values and no form of G's password.

#### E2E-34-15 Load failures, Try again and freshness
**AC:** AC1. **Tags:** `@t34`, `@t34-T6`, `@outage`, `@recovery`.

**Given:** Moderator M with the queue open; Order A placed.

**Steps:**
1. Arm `holdNext(page, isQueueRequest)`, reload, release with `fail`, press **Try again**.
2. Place Order N through the API; reload (there is no Refresh control).
3. Arm `holdNext(page, isStaffDetailRequest)`, open A, release with `fail`, reload.
4. With A's row shown (`showRow`), an Admin confirms A through the API; M reloads the queue, then opens A's detail.

**Assert:**
- Step 1 shows the alert with **Try again** and neither rows nor the empty state; rows follow.
- Step 2: `showRow(N, 'PLACED')` finds N on the page `findInQueue` reports (Placed is oldest first, so N is on the last page). Freshness and automatic refresh belong to Tickets 44 and 48.
- Step 3 shows the detail's alert, not the not-found view; the reload shows A.
- Step 4: `findInQueue` no longer finds A under Placed and the reloaded page lists the API page's rows; A's detail shows Confirmed by the Admin, with no Confirm control.

#### E2E-34-16 A placement replay after confirmation keeps one Confirmed Order
**AC:** AC3. **Tags:** `@t34`, `@t34-T6`, `@recovery`, `@cross-25-34`.

**Given:** Customer K (with an email) signed in with P in the cart; Moderator `ApiSession`.

**Steps:** K places with `loseCheckoutAnswer(page, isPlacementRequest)`; after `arrived()` the Moderator confirms the stored Order; K's test calls `stop()` so the replay is answered, then K presses **Try again**.

**Assert:** the replay shows the same Tracking Number; `storedOrders({ customer: K })` grew by one in total; status stays `CONFIRMED`; one `ORDER_PLACED` and one `ORDER_CONFIRMED` event.

### T7: sanity, accessibility and layout

#### E2E-34-20 Smoke
**AC:** AC1, AC2, AC6. **Tags:** `@t34`, `@t34-T7`, `@smoke`.

**Steps:** an API guest Order; a Moderator signs in with the password; **Orders** from `/staff`; `showRow` on Placed; open the row; confirm; reload. Then a Customer `ApiSession` reads the queue, and a call with no token reads it.

**Assert:** the row and detail show the Tracking Number and total; after the reload the status is "Confirmed". The Customer gets `403 ACCESS_DENIED`, the anonymous call `401 AUTHENTICATION_REQUIRED`, both `no-store` with `X-Request-ID`. The duration is recorded in the evidence, not asserted.

#### E2E-34-21 Keyboard, focus, labels and the 375 px and 1280 px layouts
**AC:** AC6. **Tags:** `@t34`, `@t34-T7`, `@a11y`, `@compat`.

**Given:** a Placed Order A and a flagged Placed Order F; Moderator M.

**Steps:** keyboard only at 375 px: from `/staff` Tab to **Orders** and press Enter; change the tab by keyboard; page with **Next** by keyboard to A's row (`findInQueue`'s page), Tab to its link and press Enter; Tab to **Confirm order** and press Enter; press Escape in the dialog; open it again and confirm by keyboard. Repeat the layout checks at 1280 px, for an empty tab, the stale alert and a failed load. The empty tab is layout-only: `page.route` fulfils the next queue request with `{items: [], page: 0, size: 20, totalItems: 0}` (the shared schema never has an empty tab; the empty copy itself is U-F2). The stale alert: M opens F's detail, an Admin confirms F through the API, then M confirms. The failed load uses `holdNext` released with `fail`.

**Assert:**
- The table has a caption and column headers; each row link's name is the Tracking Number; status, review and payment are text, not colour alone.
- The dialog moves focus inside, keeps it there (`trapFocus`), returns it to **Confirm order** on Escape and sends nothing; "Order confirmed." is announced (polite status region) and focus stays on the heading after the dialog closes; the stale and failure alerts are `role="alert"`.
- `expectTargets` at both widths on the **Orders** link, the tab buttons (`aria-pressed`), row links, pager buttons, **Confirm order**, the dialog's **Confirm order** and **Cancel**, and **Try again**; the focus ring is amber (`accentColour`).
- `horizontalOverflow` is 0 for the queue (a table scroll container is allowed if the plan keeps the design's), the detail, the dialog, the empty tab and the failure state.

### T8: demonstration

#### E2E-34-30 Demonstration
**Tags:** `@t34`, `@t34-T8`. Skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository, as `accountOrdersDemo.spec.ts`.

Runs the plan's demo steps with synthetic values: a guest Order with a flagged line and an account Order (Customer with an email) from checkout; a Moderator paging the Placed tab (oldest first, rows found with `showRow`), reading order-level details and confirming both; the stale second confirm by an Admin with the automatic reload and neutral alert; the review still pending on the flagged Order and COD uncollected; the Customer's history showing Confirmed; exactly one confirmation email captured for the account Order and nothing for the guest Order; the Moderator refused on Users and roles, a full profile and a price change. Writes `steps.txt` per browser project with the revision and one PASS line per step in fixed phrases, holding no Tracking Number, Order id, password, mobile or address.

## Node integration test

**N-34-01**, `tests/staffOrders.integration.test.ts` (Vitest `integration`): a fresh Customer's queue read answers `403`, then the queue without a Bearer answers `401` in the same case (the `403` is its positive control, because the catch-all `denyAll` already answers `401` before the routes exist, plan V1). Under the harness (`it.skipIf` without `MEDI_WISH_TEST_SCHEMA`): a Moderator finds an Order placed through the API by a fresh Customer without an email (the `placeOrderAsCustomer` pattern; Node `fetch` keeps no guest cookies, and no notification is written), paging through Placed until it appears, confirms it, reads `CONFIRMED`, and a second confirm with the old version answers `409 STALE_UPDATE`.

## Cross-story cumulative cases

| Story | Tag | Cases | Shared contract and expected result |
| --- | --- | --- | --- |
| 03 sessions | `@cross-03-34` | 11 | A staff session revoked by a role change is refused on the next request (`401`) and the page goes to `/sign-in`; every staff case also crosses the 10 s access-token refresh |
| 08 staff roles | `@cross-08-34` | 02, 10, 11 | Admin and Moderator both confirm (S6 inheritance); DeliveryPerson and Customer refused; demotion revokes the sessions at once (`401`, not `403`), re-promotion restores after a password sign-in; `/staff` gains **Orders** for both roles while **Users and roles** stays Admin-only |
| 12 addresses | `@cross-12-34` | 10 | Only the Order's delivery snapshot is shown; unused saved addresses never reach staff |
| 13 full profiles | `@cross-13-34` | 10 | The Admin-only profile route and its access audit are untouched by order review |
| 14 catalog | `@cross-14-34` | 05 | Catalog edits after placement change no accepted line |
| 25 checkout | `@cross-25-34` | 01, 03, 05, 16 | Guest and account Orders from checkout enter the queue; placement replay after confirmation adds nothing and keeps `CONFIRMED`; `storedOrders.outbox` still counts `ORDER_PLACED` only |
| 26 notifications | `@cross-26-34` | 02, 06, 13 | `ORDER_CONFIRMED` commits with the transition only for an account Order whose user has an email, and is delivered by email only (no SMS) through the same worker, capture and status read; guest and no-email confirms write no event; at most one per Order (`uk_outbox_events_order`); later events still fan out |
| 33 history | `@cross-33-34` | 01 | The Customer's list and details show "Confirmed" with no staff identity. Ticket 33's client projection and `orderHistorySupport` checks pin `PLACED` today, so both must accept `CONFIRMED` in this ticket |

Ticket 30 (guest tracking) merged into `dev` first, so Ticket 34 adds `@cross-30-34`: **E2E-34-22** (`staffOrdersRegression.spec.ts`) places a guest Order, a Moderator confirms it through the API, the guest tracks it at `/track`; the `GET current` body matches the stored Order with status `CONFIRMED`, the chip reads "Confirmed" and neither the answer nor the page holds the Moderator's username. Unit: `tests/orders.test.ts` accepts a Confirmed tracked Order.

## Owned by unit and backend IT

| Behavior | Owner |
| --- | --- |
| Transition table (only `PLACED → CONFIRMED`), version check, event creation, role projections | U1 (backend units) |
| Database race with a barrier, rollback of status, audit and intent together, constraint on status values | I1 backend IT on real PostgreSQL |
| Restart between commit and worker delivery | Plan IT-34-02 restart case (confirm, restart on the same database, one `EMAIL` sent); Ticket 26 ITs cover the generic worker recovery |
| Migration on an empty database and upgrade from the previous schema | Backend migration IT |
| Statement count independent of page size and line count | Backend performance IT |
| Client projections, tab state, confirmation dialog, stale (`409`), uncertain and failure outcomes | Frontend units U-F1–U-F5 (T3) |

## Existing specs affected

Never delete coverage; record each change on the spec's mirror page.

- **Edit:** `staffRoles.spec.ts` E2E-08-29 also asserts **Orders** for Admin and Moderator (and still no **Users and roles** for the Moderator); `orderHistorySupport.ts` and its unit rows accept `CONFIRMED`; `notificationStatus.ts` `awaitDeliveryState` gains the event-type filter.
- **Rerun unchanged, as focused guards:** `@t33` (`accountOrders*.spec.ts`), `@t25` (`checkout*.spec.ts`), `@t26` (`orderNotificationsApi.spec.ts`) and N-26-01, `staffRoles*.spec.ts` (08), and the StaffHome link tests E2E-14-04 (`catalogUi.spec.ts`) and E2E-16-09 (`discountUi.spec.ts`). `matrix.spec.ts` covers no staff page and is not rerun.

## Sanity

The sanity subset is **E2E-34-20** (Chrome and Edge), **N-34-01** and `npm run probe` against the test API as a liveness guard. It is the post-merge check on `dev`; before the story closes the focused set under Commands runs. `tools/health-probe.ts` reads only liveness and readiness and holds no credentials, so it is run unchanged, not extended.

## Commands

From the worktree's `frontend`, with the 55433 cluster up and `backend/target/medi-wish.jar` built.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
# $env:MEDI_WISH_TEST_PORT_SHIFT='100'   # only if 18115 or 3115 is busy
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
cd ..\backend; .\mvnw.cmd -o -q -DskipTests package; cd ..\frontend
npx playwright test --project=chrome --grep "@t34-T5"          # loop, one task at a time
npx playwright test --grep "@t34"                              # every case, both browsers (30 skips without the demo folder)
npx playwright test --grep "@cross-(03|08|12|13|14|25|26|33)-34"
npx playwright test --grep "E2E-34-20"                         # sanity
npx vitest run --project unit tests/staffOrdersSupport.test.ts tests/notificationStatus.test.ts tests/orderHistorySupport.test.ts
npx tsc --noEmit; npx eslint tests --max-warnings 0
```

N-34-01 and the probe run under `startTestApi`, as the Ticket 26 command does, with `tests/staffOrders.integration.test.ts`.

A task's gate is its `@t34-T<n>` tag plus every earlier gate of this ticket. **Before the story closes** (focused runs only, never a full `npx playwright test`), on Chrome and Edge: `@t34`; `npx playwright test staffRoles`; `--grep "@t33|@t25|@t26"`; `--grep "E2E-14-04|E2E-16-09"`; plus the backend focused tests named by the plan, `npm run verify` (lint, typecheck, units, build; not alongside Playwright) and N-34-01. **After the merge into `dev`:** the Sanity set only.

## Deviations while writing the specs

Recorded 2026-12-08, when the specs were written test-first:

- The queue's Payment cell is checked as `COD` or `Cash on Delivery` (`paymentCellText`): the design shows `COD` and plan §7.2 names the method. The detail's payment disclosure keeps the exact "Cash on Delivery · not collected".
- E2E-08-29 (`staffRoles.spec.ts`) also carries `@cross-08-34`, so the `@cross-08-34` grep includes the **Orders** link check named under Existing specs affected.
- `staffOrdersSupport.ts` adds, beside the helpers named above: `expectStaffError` (bounded envelope with the backend message and echoed request id), `expectStaleAnswer` (`409 STALE_UPDATE`), `storedOrderOf` (exactly one stored Order), `acceptedSnapshot` (Ticket 33's `orderSnapshot` without `status`, for the unchanged-Order checks), `queueHit` (`findInQueue` that must find the Order), `signInFor` (a fresh access token for `awaitDeliveryState`), `captureNames`/`newCaptures` (the capture files written after a baseline), `openStaffDetail` (opens a detail page and checks its answer) and `confirmInPage` (confirms through the page and dialog, returning the answer).
- The SQL-reader unit rows of `staffOrdersSupport.test.ts` and `orderHistorySupport.test.ts` need `TEST_DB_HOST`/`TEST_DB_PORT` set (as in Commands); `psql` itself is mocked.

## Verification

Record each run here with the revision, date, commands and counts per file and browser. Keep environment blocks separate from failures.

**Focused story-close run, 2026-12-08, `c7fcba6` plus the two uncommitted test-helper fixes below.** Native Windows, cluster 55433 (UTF8), jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package`, ports 18115/3115 free (no `MEDI_WISH_TEST_PORT_SHIFT`). Playwright and `npm run verify` never ran together.

| Command (from `frontend` unless noted) | Result |
| --- | --- |
| Backend, throwaway `TEST_DB_*` role (dropped afterwards, no `mw_%` schema left): `.\mvnw.cmd -o verify -Dspring-boot.repackage.skip=true -Dtest=StaffOrderRequestsTest,StaffOrderServiceTest,StaffOrderViewsTest,StaffOrderControllerTest,StaffOrderSecurityTest,ChannelRuleTest,OrderMessagesTest,NotificationStatusSecurityTest,OrderHistorySecurityTest,NotificationWorkerTest,SecurityConfigurationTest -Dit.test=StaffOrderIT,StaffOrderAccessIT,OrderConfirmationMigrationIT,StaffOrderPerformanceIT,OrderHistoryIT,OrderMigrationIT,OrderNotification*IT,OrderHistoryAccessIT` | 80 unit and 72 integration tests, 0 failed, `BUILD SUCCESS` |
| `npx playwright test --grep "@t34"` (Chrome and Edge) | First run: 11 passed, 18 failed, 3 skipped (bug 1). After fixes: **29 passed, 3 skipped** (E2E-34-30 both browsers without `MEDI_WISH_DEMO_DIR`; E2E-34-06 Edge, Chrome-only by design) |
| `npx playwright test staffRoles` | 116 passed |
| `npx playwright test --grep "@t33\|@t25\|@t26"` | 51 passed, 3 skipped (E2E-33-30 demo both browsers; E2E-26-01 Edge, by design) |
| `npx playwright test --grep "E2E-14-04\|E2E-16-09"` | 6 passed |
| N-34-01 and `npm run probe` under `startTestApi` | 1 file, 2 passed, 0 skipped; liveness and readiness `up` |
| `npx vitest run --project unit tests/staffOrdersSupport.test.ts tests/notificationStatus.test.ts tests/orderHistorySupport.test.ts`; `npx tsc --noEmit`; `npx eslint tests --max-warnings 0` | 3 files, 96 passed; clean; clean |
| `npm run verify` | Before the fixes: lint, typecheck, 90 unit files / 2,227 tests, build passed. After the fixes: the same, 90 files / 2,227 tests (the new rows sit in an existing test), build passed |

Bugs found (both in the test helper `tests/browser/staffOrdersSupport.ts`; no feature-code change):

1. `queueUi(page).row` filtered table rows with `has: table.getByRole('link', …)`. Playwright resolves a `has` locator inside each row, so it looked for a table within the row and never matched: every `showRow` and cell check failed (E2E-34-01, 03, 05, 10, 12, 14, 15, 20, 21). Now `has: page.getByRole('link', …)`.
2. `expectStaffJson` refused any `Set-Cookie`. Every Bearer-authenticated route (also `/api/user/me/orders`, `/profile`, `/addresses`, checked by a throwaway probe against the jar) answers an expired `XSRF-TOKEN=` when the caller sends that cookie, which an `ApiSession` holds right after its token refresh; E2E-34-03 hit it during a long page walk. Existing API behavior, not Ticket 34's, so the check now tolerates only that empty, expiring `XSRF-TOKEN` and still refuses any other cookie or a token with a value (three new rows in `tests/staffOrdersSupport.test.ts`). Ticket 33's `expectPrivateJson` has the same latent strictness; it did not fail here and is unchanged.

**Rerun at `5c12b01`, 2026-12-08** (after implementation review rounds 2–4: the 128 KiB detail bound `3c081b3`, Confirm order hidden during a **Try again** reload `2b0ef8e`, focus kept after the dialog's queued `close` `5c12b01`; frontend only, so the backend and N-34-01 rows above still apply). Same environment; `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433` and `PSQL` set (a first attempt without them stopped at `testApi.ts` with the explicit-target error: an environment block, not a failure).

| Command (from `frontend`) | Result |
| --- | --- |
| `npx vitest run tests/StaffOrderDetail.test.tsx tests/staffOrders.test.ts`; `npx tsc --noEmit`; eslint | 2 files, 53 passed (the new held-reload row fails without `2b0ef8e`); clean; clean |
| `npx playwright test --grep "@t34"` (Chrome and Edge) | **29 passed, 3 skipped** (same skips as above), including the new heading-focus assertion in E2E-34-21 |
| `npm run verify` | lint, typecheck, 90 unit files / 2,228 tests, build passed |
| In-app browser walk-through (synthetic data on the test API and `next start`, 3115) | Moderator: `/staff` shows **Orders**; Placed tab lists the guest and account Orders oldest first; detail shows lines, Total, closed disclosures; the dialog confirms, "Order confirmed." shows, the chip reads Confirmed and focus stays on the `h1`; History shows Confirmed with the actor; the Confirmed tab lists it; 375 px has no page overflow (the table scrolls in its card). Customer: My orders shows the Order as Confirmed; `/staff/orders` sends a Customer back to `/account` |

**Merged with `dev` (Ticket 30), `915ac92`, 2026-12-08.** Conflicts were in docs, the changelog (027 then 034), `CheckoutApi`, the two migration ITs (row snapshots drop both `guest_credential_version` and `version`), `Alert` (Ticket 30's `urgent` replaces Ticket 34's `role`) and `lib/orders.ts` (the shared detail/tracked projection accepts `CONFIRMED`). Ticket 34 merged second, so it adds `@cross-30-34` (E2E-34-22).

| Command | Result |
| --- | --- |
| Backend, throwaway role (dropped, no `mw_it_%` schema left): `-Dtest=StaffOrder*Test,ChannelRuleTest,OrderMessagesTest,NotificationStatusSecurityTest,SecurityConfigurationTest,GuestOrder*Test -Dit.test=StaffOrderIT,StaffOrderAccessIT,OrderConfirmationMigrationIT,OrderNotification*IT,GuestOrderCredentialMigrationIT,GuestOrderTrackingIT,OrderHistoryIT,OrderMigrationIT` | 83 unit and 72 integration tests, 0 failed |
| `npx playwright test --grep "@t34\|@t30"` (Chrome and Edge) | **59 passed, 5 skipped** (demo cases without `MEDI_WISH_DEMO_DIR`, Chrome-only cases on Edge). A first attempt stopped at API start-up because the IT run's `-Dspring-boot.repackage.skip=true` had left a thin jar; rebuilt with `package` (environment block) |
| `npm run verify` | lint, typecheck, 94 unit files / 2,302 tests, build passed |

**Post-merge sanity on `dev` (2026-12-08, merge `3554184`, jar rebuilt with `mvnw -o -q -DskipTests package`).** `npx playwright test --grep "E2E-34-20"`: 2 passed (Chrome 4.2 s, Edge 2.8 s). With an API started through `startTestApi` (throwaway 55433 schema, `MEDI_WISH_API_URL` set): `npx vitest run --project integration tests/staffOrders.integration.test.ts` 2 passed (ran, not skipped); `npm run probe` `{"liveness":"up","readiness":"up"}`. The API was stopped and its role, schema and folders removed.

## Open items for the implementation plan

Settled by plan §4, §7, §8.4 and the 2026-12-08 owner answers: routes, query keys, `415 INVALID_REQUEST` for a non-JSON confirm, size 20, sort, component-state tabs, `409 STALE_UPDATE` for every refused confirm (no `ORDER_STATUS_CONFLICT`, plan D7), the native dialog without a checkbox, one Admin/Moderator projection, a generic detail document title (no Tracking Number), the not-found view for a malformed id, status text only for the Customer, `ORDER_CONFIRMED` as email only, the review copy. Nothing is still open.
