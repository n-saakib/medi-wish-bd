# AddressBookIT.java

Source: [src/test/java/bd/mediwish/auth/AddressBookIT.java](../../../../../../../src/test/java/bd/mediwish/auth/AddressBookIT.java).

Ticket 12 saved address book over real HTTP and a PostgreSQL 18 schema (`integration`, `contract`, `regression`, `security`), one application with `MovableAddressChangeCalendar` reset to a fixed instant before each test. Synthetic values only.

- **Round trip** A Bengali address round-trips; moving the default bumps both versions; removing the default promotes the oldest survivor; with equal creation times the lower id is promoted.
- **Full book** A replayed create is `200` and changes nothing, also when it asks for the default with padded values; a new id is `409 ADDRESS_BOOK_FULL`, a reused id with other values `409 ID_CONFLICT`; a create sent again after removal creates and counts again.
- **Refused commands** A null field, broken JSON, non-canonical ids, stale versions and clearing the default are bounded errors that change no row.
- **Closing account** Reads work; create, edit and removal are `409 ACCOUNT_CLOSING`.
- **Statement counts** A create, edit and removal use no more statements with a fuller book, at most 25.
- **Only the address tables** Every other table, including a placed Order's copy, hashes as before; nothing has a foreign key to `saved_addresses`.
- **Ownership** Another User never sees, edits or removes a row, has an own allowance, and may reuse the same id.
- **Weekly and monthly limits** (Ticket 12) The sixth change in a Dhaka week is `409 ADDRESS_CHANGE_LIMIT_REACHED`, only real changes count (a refused command, an edit of an unknown address included, uses nothing) and removal stays free; the boundaries are checked to the microsecond at the week start, across weeks of one month, for a week across two months and with rows at both exact ends; `per-week` and `per-month` overrides are enforced independently; pruning drops only rows before the earlier window start and only with a committed change.

A role below the address routes' minimum and missing or revoked tokens are covered by `catalog/RouteAccessIT`; field rules and body limits by the unit tests. Captured logs omit every tracked value.
