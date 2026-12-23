# `AccountClosureTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureTestApi.java)

Ticket 46 IT helper (T1; package-private). It reaches the production code only over HTTP and SQL, because `AuthApi` is package-private in `bd.mediwish.auth`.

- Routes and contract: `CLOSURE` (`/api/user/me/closure`), `request`, `send` (any body), `raw` (explicit media type), `progress`, `requested`, and the view checks `view(response)` / `view(response, state, openItems)` (status 200, `no-store`, one `X-Request-ID`, no cookie, exactly `state`, `requestedAt`, `openItems`, `requestedAt` null while ACTIVE, and any time already at microsecond precision via `assertMicrosecondPrecision`). `requestedAt(view)` parses the time as sent and never truncates it; `rawRequestedAt` gives the text for byte-for-byte E1 to E2 comparison.
- Sessions: `staff(role)` registers an Admin, Moderator or DeliveryPerson with a known password and signs in; `customer(mobile)` registers a Customer with a known password and signs in through raw login (captures the `MW_REFRESH` cookie); `refresh`, `refreshed`, `logout`, `signIn`.
- `waiting()`, `seedData(actor)`, `closing(s1, s2)`: a Customer with nothing open, closing by SQL, with two saved addresses, a cart with a merge and two sessions, and the `Waiting` record of what it held; `race(first, second)`: two calls released together by a barrier (`Pair`).
- `tablesHolding(value)`: the base tables of this run's schema with a row whose text holds the value (the erasure search).
- SQL readers: `closureState` (state and `users.closure_requested_at`, read back as PostgreSQL keeps it), `storedRequestTime`, `closeBySql`, `audits`, `auditTotal`, `attempts` (`current_password_attempt_limits`), `activeSessions`, `outbox`, `orderCount`.
- `secretsOf(fixture)`: the passwords, tokens, refresh cookies, mobile, email, Tracking Numbers and address line that no answer and no log may hold.
- R1 fingerprint: `fingerprint(userId)` is the users row without `account_state` and `closure_requested_at`, saved addresses, the account cart, the Orders and every Order-side table, and the audit count; `withoutAudit`, `userRow`, `orderSide` slice it.
- Race gate: `holdUser` (`SELECT ... FOR UPDATE` on the users row) and `closeAndRelease` write the closing state and commit while a command waits in authentication.
- Restricted commands over HTTP: `profile`, `editName` (also with an already read profile, so a gated call is a single PUT), `editMobile`, `editMobileWith`, `addressCreate`, `addresses`, `addressEdit`, `addressDelete`, `cartMerge`, `checkoutTyped`, `checkoutSaved`.
- Fixture: `closingFixture(extended)` builds a Customer K with two sessions S1 and S2, the Orders `placed`, `refundable` (pending refund request), `cancelled` and `settled` (collected), plus `placed2` and `out` when extended, saved addresses, a two-line cart and a guest Order with the same mobile; `guestOrder`. `expectedOpenItems()` is 2 (4 extended).
- Recovery: `recoveryAdmin`, `recoveryCode`, `completeRecovery` (Ticket 07 routes).

## Ticket 47 additions (T5; tests first, the production classes they name do not exist yet)

Completion readers are keyed by the User id, because a completed account's username is `closed:<32 hex>` (or unreadable) and no username-keyed reader finds it.

- `CLOSED`, `CLOSED_PASSWORD` (`!closed`), `CLOSED_USERNAME`, `closedUsername(id)`; `view` also accepts `CLOSED` (it must carry `requestedAt`, `openItems` 0) and `closedView(response, id)` checks that `requestedAt` equals the stored request and completion time (immediate branch).
- `closedState(id)` (`account_state`, `closure_requested_at`, `closed_at`), `storedClosedAt`; `removedData(id)` (profile columns, username, hash, address, address-change, attempt, cart and merge rows, active sessions, live recovery codes), `assertRemoved(id)` and `assertRemovedKeepingUsername(id, username)` (C4 and C14); `completionAudits(id)` (`ACCOUNT_CLOSED`, no session); `sessionReasons(id)`; `liveRecoveryCodes(id)`.
- `retainedEvidence(id)` / `retainedEvidence(id, skip, deliveries, allowEmpty)`: the C5 fingerprint (Order row, every Order-side table, optionally the notification delivery rows), which **refuses an empty Order set** unless `allowEmpty` (`requireEvidenceOrders`, unit-tested), so two empty reads cannot pass as equal.
- `runClosurePass()` (one explicit `ClosureSweep.runOnce()`; the scheduled sweep is off in tests via `TestDatabase`), `restart(Map)` (the in-process application with changed properties, re-pinning the calendar), `awaitClosed(id)`.
- Fixtures: `finishingFixture()` (`refundable` Pending, `uncollected`, `settled`, guest Order, 3 addresses with change rows, a cart; `openItems 2`) and `historyFixture()` (`settled`, `cancelled`, `rejected`; count 0); `resolveRefund`, `rejectRefund`, `collect`; `formerStaff(role)`, `demote(person)` and `demotedCustomer(role)` (a Moderator or DeliveryPerson demoted by the Admin through the real route, so a `user_role_changes` row exists and completion keeps its username); `admin()`.
- `fingerprint` also subtracts `closed_at` from the users row.
- `closingFixture` and `historyFixture` merge one guest-cart line before seeding the cart (`seedCartWithMerge`), so the account has a `cart_merges` row and the "no merge row after completion" check can fail.
