# `CancellationTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationTestApi.java)

Ticket 38 IT helper (plan section 5), wrapping `DeliveryOutcomeTestApi`. Written test-first: everything goes over HTTP and SQL, so it compiles before the production classes exist.

- **Constants.** Routes (`CUTOFF_ROUTE`, `GUEST_CANCEL`), the three cutoffs, the eight statuses, the three `cancellation` options, a synthetic `REASON`, and the exact key sets of the account Order, the tracked guest Order, a staff history entry, the setting and an audit change; `CUSTOMER_FORBIDDEN_KEYS` (no reason, actor, cutoff or `version` in customer payloads; the reason rule holds only for Orders without a Ticket 35 refund request, whose `payment.refund.reason` is the customer's own).
- **Rules.** `option(status, cutoff)` is the section 5 matrix (`SELF_SERVICE` iff Placed/Confirmed/Ready ranked below the cutoff; `SUPPORT` for other non-terminal; `NONE` for Delivered, Returned, Cancelled); `staffAllowed(status)`.
- **Commands.** `customerCancel` (exactly `{}`), `guestCancel` (fresh CSRF pair, access cookie), `staffCancel`/`staffBody` (`{version, reason}`), `staffCancelled`, `selfCancel`, `cancelledOrder(staff|null, order)`; setting `cutoffRead`, `cutoffWrite`, `setCutoff`, `cutoff`, `setting` (exact keys, `no-store`, at most 20 changes newest first), `resetCutoff` (SQL; empties the audit) and `restoreDefault`.
- **Views.** `accountDetail`, `tracked`, `staffDetail` (history entries exactly `{status, at, actor, note, byCustomer}`), `lastHistory`, `open`, `customerView`, `optionShown`, `staffView`.
- **Builders and SQL.** `orderIn(status, customer, staff, assignee)` for all eight statuses through real routes (Cancelled is a Ticket 37 rejection, `rejected`); `storedStatus`, `cancellationRow` (`CancellationRow`), `cancellationActorId`, `cancelEvents`, `storedCutoff`, `guestEmailColumns`, `cutoffAudit` (`CutoffChange`, newest first), `orderSide`, `written`.
- **Lock holders.** `holdSettings(value)` and `holdOrder(id)` on their own JDBC connection, `pid`, and the IT-38-06a commit gate `holdCancelCommit(orderId, key)` (a deferred constraint trigger running `pg_advisory_xact_lock`) with `advisoryGate(key)`.
- **Guest tokens.** `forgedGuestToken` (signed with the synthetic test secret; an expired cookie, with a token issued now as its positive control). The Ticket 45 revocation row uses the delivered staff regeneration route, not SQL.

Ticket 39: the exact staff detail keys gain `revision` and `revisions`; the customer line keys gain `originalQuantity` and the summary keys `originalTotal`.

Merge with Ticket 38 (2026-12-13): `ACCOUNT_KEYS` (and so `TRACKED_KEYS`) end with Ticket 35's `payment`; the customer shape check expects a cancelled Order's payment to be unpaid with no refund action or request.

Ticket 43 (test-first): the staff detail key set now has `cancellationRequest` between `assignments` and `guestAccess`; the constant `REQUESTED` is new and the customer and guest shape check accepts `cancellation = "REQUESTED"` only with status `OUT_FOR_DELIVERY` or `FAILED_DELIVERY`.
