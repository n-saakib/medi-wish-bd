# `tests/apiErrors.test.ts`

Source: [source](<../../tests/apiErrors.test.ts>).

## Purpose

Public mapping units (one table) for CURRENT_PASSWORD_INVALID, STORAGE_UNAVAILABLE, IMAGE_LIMIT_REACHED, STALE_UPDATE, ACCESS_DENIED and NOT_FOUND. Each maps to its stable shared message key and externalized English copy, without displaying API diagnostics. CURRENT_PASSWORD_INVALID (the one Ticket 05 code that remains, used by email and mobile changes) is checked independently of server message text.

IMAGE_LIMIT_REACHED stays in the table because `ProductImages` chooses that message itself. The copy of the other image, discount, address, role and import codes is read by the component tests of the pages that show it: `ProductImages`, `DiscountManager`, `OrderPlaced`, `AddressBook`, `UserRoleForm` and `CatalogImport`.

## Ticket 19 caller cancellation

Four cases for `apiRequest`: a caller signal aborted before the call rejects with `REQUEST_FAILED` and the fetcher sees an aborted signal; aborting during the fetch aborts the fetcher's signal; without a caller signal the 10-second timeout still aborts (fake timers: not at 9,999 ms, at 10,000 ms); and the `abort` listener added to the caller signal is removed afterwards.
