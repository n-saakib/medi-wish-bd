# `tests/apiErrors.test.ts`

Source: [source](<../../tests/apiErrors.test.ts>).

## Purpose

Public mapping units (one 12-row table) for CURRENT_PASSWORD_INVALID, STALE_UPDATE, ROLE_CHANGE_REFUSED, ACCESS_DENIED and NOT_FOUND. Each maps to its stable shared message key and externalized English copy, without displaying API diagnostics.

Ticket 15 checks translated bounded copy for IMAGE_INVALID, IMAGE_LIMIT_REACHED and STORAGE_UNAVAILABLE.

## Ticket 16

Ticket 16 verifies both conflict error codes resolve to their exact bounded externalized English copy.

Ticket 12 verifies the bounded ADDRESS_BOOK_FULL and ADDRESS_CHANGE_LIMIT_REACHED translation mappings.

## Ticket 05 email recovery

Of the Ticket 05 codes, only CURRENT_PASSWORD_INVALID remains (used by email and mobile changes); its exact accepted copy is checked independent of server message text.

Ticket 21 adds the four `IMPORT_*` codes with their exact copy.

## Ticket 19 caller cancellation

Four cases for `apiRequest`: a caller signal aborted before the call rejects with `REQUEST_FAILED` and the fetcher sees an aborted signal; aborting during the fetch aborts the fetcher's signal; without a caller signal the 10-second timeout still aborts (fake timers: not at 9,999 ms, at 10,000 ms); and the `abort` listener added to the caller signal is removed afterwards.
