# `AccountClosureTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureTestApi.java)

Ticket 46 IT helper (T1; package-private). It reaches the production code only over HTTP and SQL, because `AuthApi` is package-private in `bd.mediwish.auth`.

- Routes and contract: `CLOSURE` (`/api/user/me/closure`), `request`, `send` (any body), `raw` (explicit media type), `progress`, `requested`, and the view checks `view(response)` / `view(response, state, openItems)` (status 200, `no-store`, one `X-Request-ID`, no cookie, exactly `state`, `requestedAt`, `openItems`, `requestedAt` null while ACTIVE, and any time already at microsecond precision via `assertMicrosecondPrecision`). `requestedAt(view)` parses the time as sent and never truncates it; `rawRequestedAt` gives the text for byte-for-byte E1 to E2 comparison.
- Sessions: `staff(role)` registers an Admin, Moderator or DeliveryPerson with a known password and signs in; `customer(mobile)` registers a Customer with a known password and signs in through raw login (captures the `MW_REFRESH` cookie); `refresh`, `refreshed`, `logout`, `signIn`.
- SQL readers: `closureState` (state and `users.closure_requested_at`, read back as PostgreSQL keeps it), `storedRequestTime`, `closeBySql`, `audits`, `auditTotal`, `attempts` (`current_password_attempt_limits`), `activeSessions`, `outbox`, `orderCount`.
- R1 fingerprint: `fingerprint(userId)` is the users row without `account_state` and `closure_requested_at`, saved addresses, the account cart, the Orders and every Order-side table, and the audit count; `withoutAudit`, `userRow`, `orderSide` slice it.
- Race gate: `holdUser` (`SELECT ... FOR UPDATE` on the users row) and `closeAndRelease` write the closing state and commit while a command waits in authentication.
- Restricted commands over HTTP: `profile`, `editName` (also with an already read profile, so a gated call is a single PUT), `editMobile`, `editMobileWith`, `addressCreate`, `addresses`, `addressEdit`, `addressDelete`, `cartMerge`, `checkoutTyped`, `checkoutSaved`.
- Fixture: `closingFixture(extended)` builds a Customer K with two sessions S1 and S2, the Orders `placed`, `refundable` (pending refund request), `cancelled` and `settled` (collected), plus `placed2` and `out` when extended, saved addresses, a two-line cart and a guest Order with the same mobile; `guestOrder`. `expectedOpenItems()` is 2 (4 extended).
- Recovery: `recoveryAdmin`, `recoveryCode`, `completeRecovery` (Ticket 07 routes).
