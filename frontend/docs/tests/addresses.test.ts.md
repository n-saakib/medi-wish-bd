# `tests/addresses.test.ts`

Contract/projector units cover accepted data, exact keys, returned cap, UUID/version/default invariants and advisory allowances. The `keys` test is the owner of the shared exact-keys check (null, text, array, missing, replaced and extra keys). Ticket 69 G69-40 rows also refuse a null book, allowance or item, a string limit, items that are not an array or exceed the limit, a missing item key, a non-string text field, a non-boolean default flag and more remaining this month than per month, and further untrusted-book rows on field bounds, ids and defaults. API command tests assert exact method/path/headers/body, create 201 and 200 replay, body-free versioned DELETE and bounded errors.

Verification: focused address projector/component units and the existing Ticket 12 browser suites. Full cumulative evidence is recorded by the story coordinator.

Ticket 47: a book with `accountState: 'CLOSED'` is rejected (the projection stays two-valued; a read that raced a completion is refused once and the next request is `401`).
