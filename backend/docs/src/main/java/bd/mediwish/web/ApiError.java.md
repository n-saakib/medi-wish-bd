# `ApiError.java`

Source: [ApiError.java](../../../../../../../src/main/java/bd/mediwish/web/ApiError.java)

Single owner of bounded public error codes, HTTP statuses and externalized error.<CODE> message keys. Ticket 08 adds STALE_UPDATE and ROLE_CHANGE_REFUSED, and Ticket 11 adds ACCOUNT_CLOSING (all 409). Existing authentication, validation, rate-limit and error codes retain their statuses.

Package-private enum that is the single owner of public API error codes, their HTTP statuses and their message keys. Each constant's `messageKey` is `error.<CODE>`, its English message in `messages.properties`.

| Code | Status |
| --- | --- |
| `INVALID_REQUEST` | 400 |
| `AUTHENTICATION_FAILED` | 401 |
| `AUTHENTICATION_REQUIRED` | 401 |
| `CURRENT_PASSWORD_INVALID` | 400 |
| `ACCESS_DENIED` | 403 |
| `NOT_FOUND` | 404 |
| `METHOD_NOT_ALLOWED` | 405 |
| `DUPLICATE_USER` | 409 |
| `ACCOUNT_CLOSING` | 409 |
| `STALE_UPDATE` | 409 |
| `PRICE_REQUIRED` | 409 |
| `CATEGORY_NAME_TAKEN` | 409 |
| `ID_CONFLICT` | 409 |
| `ROLE_CHANGE_REFUSED` | 409 |
| `RECOVERY_REFUSED` | 409 |
| `RECOVERY_CODE_INVALID` | 400 |
| `IMPORT_FILE_INVALID`, `IMPORT_COLUMNS_INVALID`, `IMPORT_TOO_MANY_ROWS` | 400 |
| `IMPORT_ALREADY_APPLIED` | 409 |
| `TOO_MANY_ATTEMPTS` | 429 |
| `INTERNAL_ERROR` | 500 |

## Status classification

`forStatus(status)` classifies a framework error status for `ApiErrorController`: 401, 403, 404, 405 and 429 map to `AUTHENTICATION_REQUIRED`, `ACCESS_DENIED`, `NOT_FOUND`, `METHOD_NOT_ALLOWED` and `TOO_MANY_ATTEMPTS`; any other status below 500 (for example 413 or 415) becomes `INVALID_REQUEST`; 500 and above become `INTERNAL_ERROR`. The caller keeps the original HTTP status; only the code and message are chosen here.

`CURRENT_PASSWORD_INVALID` and `TOO_MANY_ATTEMPTS` come from `ApiExceptionHandler`; the access-denied handler in `SecurityConfiguration` always answers `ACCESS_DENIED`. Adding a public error means adding a constant and its message together.

## Verification

`ApiErrorsTest` checks that every constant has an externalized message and covers the status classification, including 429.

Ticket 14 adds 409 STALE_UPDATE (changed stale intent), PRICE_REQUIRED (unpriced activation), CATEGORY_NAME_TAKEN (case-insensitive name collision) and ID_CONFLICT (different payload reusing a create UUID). Each has an externalized message.


Ticket 15 adds bounded externalized IMAGE_INVALID (400), IMAGE_LIMIT_REACHED (409) and STORAGE_UNAVAILABLE (503).
Ticket 16 adds DISCOUNT_ENDED and DISCOUNT_EXCEEDS_PRICE, both 409 with matching externalized messages.
Ticket 12 adds ADDRESS_BOOK_FULL and ADDRESS_CHANGE_LIMIT_REACHED (409), with externalized messages and no change to framework status classification.
Ticket 07 adds RECOVERY_REFUSED (409: a recovery command for the Admin's own account or a non-Customer) and RECOVERY_CODE_INVALID (400: the one uniform recovery-completion failure), each with an externalized message.

CURRENT_PASSWORD_INVALID (400) is returned when an email or mobile change has a missing or wrong current password; TOO_MANY_ATTEMPTS (429) when wrong attempts exceed the limit.
Ticket 21 adds IMPORT_FILE_INVALID, IMPORT_COLUMNS_INVALID and IMPORT_TOO_MANY_ROWS (400) and IMPORT_ALREADY_APPLIED (409) for the catalog import routes, each with an externalized message.

Ticket 24 adds CART_FULL (409) for a new account cart line beyond 50 Products, with an externalized message.

Ticket 25 adds CHECKOUT_CHANGED (409: a price, Discount, Product or account cart changed after review) and PLACEMENT_CONFLICT (409: a placement id reused with other details), each with an externalized message.

Ticket 32 adds PASSWORD_EMAIL_UNAVAILABLE (409: the guest-password email is not offered for this Order now, option off or no checkout email), with an externalized message.
## Ticket 27 online payment start

Adds `PAYMENT_CONFLICT`, `PAYMENT_IN_PROGRESS`, `PAYMENT_CHANGED` (all `409`) and `PAYMENT_UNAVAILABLE` (`503`).
