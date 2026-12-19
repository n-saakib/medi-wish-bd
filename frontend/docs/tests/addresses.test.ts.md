# `tests/addresses.test.ts`

Contract/projector units cover accepted data, exact keys, returned cap, UUID/version/default invariants and advisory allowances. API command tests assert exact method/path/headers/body, create 201 and 200 replay, body-free versioned DELETE and bounded errors.

Verification: focused address projector/component units and the existing Ticket 12 browser suites. Full cumulative evidence is recorded by the story coordinator.

Ticket 47: a book with `accountState: 'CLOSED'` is rejected (the projection stays two-valued; a read that raced a completion is refused once and the next request is `401`).
