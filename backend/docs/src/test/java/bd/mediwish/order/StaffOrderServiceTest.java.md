# `StaffOrderServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderServiceTest.java)

Ticket 34 U-B2 (and the outbox half of U-B4's C4) for [`StaffOrderService`](../../../../../main/java/bd/mediwish/order/StaffOrderService.java.md) over a mocked repository and a fixed `Clock` at a nanosecond instant: the queue reads the count then the page with a `long` offset, and skips the page past the end; the detail is the header with its lines and history; an absent Order is `404` and a version mismatch or an Order no longer `PLACED` is stale, each with no write; a confirm writes, in order, the status, one audit row (actor, version + 1, the microsecond-truncated time, the MDC request id) and one outbox row for an account with an email, then re-reads; a guest or no-email Order gets no outbox row. 7 tests.

Ticket 45: the header fixture carries the guest credential version.

Ticket 37 (U-B3): the review queue; absent Order `404`; the refusal matrix with no write; approve and reject (from `PLACED` and `CONFIRMED`) in statement order.

Ticket 40: constructed with a mocked `UserRepository`; every detail re-read also verifies `assignments`. New cases: ready locks the Order then the target and writes the status, assignment and change at one time with no review read or outbox; reassign writes only the assignee and one assignment; every refused ready or reassign (ineligible or unknown target, wrong status or version, same assignee) is `409` with nothing written; an absent Order is `404`, and a stale version or wrong status `409`, before the target is read; approve and reject work while Ready; the picker is limited to 200.

Ticket 41 (U-B4): retry to another person (assignment row) and to the same person (none), returned, staff failed for an ineligible assignee; `everyRefusedOutcomeCommandIsStaleAndNothingIsWritten`; `aStaleOutcomeCommandIsRefusedBeforeAnyUserIsRead`. `insertStatusChange` is verified with its note argument.

Ticket 52: the failed-messages queue passes its flag to `count` and `page`; existing queue expectations gain the `false` flag.

Ticket 42 U-B3: the service takes a mocked `CodCollectionRepository`; `count`/`page`/`queue` gain `collectionDue`. Record and void follow C7: unknown `404` before the active read; stale version, an active collection or a non-Delivered status is `409` even with a future or before-pickup time or a differing amount without a note; time bounds and the note rule are `400` after the lock against the one `now` stored as `recorded_at`; every refusal writes nothing. Record writes one row and the version bump (no status change or outbox); void sets the void columns with `version + 1`; a record after a void is accepted. `CollectionLock.toString()` holds status and version and no amount (D18).
Ticket 38 U-B5: `cancel` from Placed, Confirmed and Ready stores the reason as `note` and one `ORDER_CANCELLED` row in order; the other five statuses, a stale version and a missing Order are refused with nothing written; a null or blank reason throws `InvalidRequestException` before the lock; the cutoff is never read.

Ticket 35 U-B3: the Refunds filter; a record above the total opens an excess request unless one is open; a void refuses an approved obligation and withdraws only a pending excess request; review refusals (own Order before the version, stale, no pending request, bounds and the [OD23] floor) write nothing; approve and reject write one decision, one bump and one intent at one instant, and a rejection opens the deferred excess request only when none was opened for the active collection. Review fix (2026-12-13): a customer request approves 0.01 once an excess request was opened for the active collection; a rejection with no active collection asks no excess check; `detail` sets `ownOrder` only for the viewer who is the Order's customer (never for a guest Order).
