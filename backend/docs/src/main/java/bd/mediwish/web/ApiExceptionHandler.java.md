# `ApiExceptionHandler.java`

Source: [ApiExceptionHandler.java](../../../../../../../src/main/java/bd/mediwish/web/ApiExceptionHandler.java)

Maps controller/domain failures to the correlated bounded envelope without logging exception text. Validation, registration shape and unreadable JSON are INVALID_REQUEST; duplicate identities conflict; authentication, current-password and throttle failures retain existing codes. Persistence/transaction failures become INTERNAL_ERROR.

Ticket 08 maps StaleUpdateException to 409 STALE_UPDATE, RoleChangeRefusedException to 409 ROLE_CHANGE_REFUSED and UserNotFoundException to 404 NOT_FOUND. Unsupported media on administrative User routes is 400 INVALID_REQUEST as frozen for those commands; existing credential routes retain 415 INVALID_REQUEST. Security AccessDeniedException still reaches the security denial handler. Filter failures use ApiErrors directly.

| Exception | Response |
| --- | --- |
| `InvalidRequestException`, `UserService.InvalidRegistrationException`, `HttpMessageNotReadableException`, `InvalidProfileException`, `InvalidCatalogException`, `InvalidMoneyException` | `400 INVALID_REQUEST` |
| `StaleUpdateException` (shared, `bd.mediwish.web`; Tickets 08, 11 and 14) | `409 STALE_UPDATE` |
| `CatalogAccessDeniedException` | `403 ACCESS_DENIED` |
| `CatalogNotFoundException` | `404 NOT_FOUND` |
| `PriceRequiredException`, `CategoryNameTakenException`, `IdConflictException` | `409 PRICE_REQUIRED`, `CATEGORY_NAME_TAKEN`, `ID_CONFLICT` |
| `RoleChangeRefusedException` | `409 ROLE_CHANGE_REFUSED` |
| `AccountRecoveryRefusedException` | `409 RECOVERY_REFUSED` |
| `RecoveryCodeInvalidException` | `400 RECOVERY_CODE_INVALID` |
| `RecoveryCommandConflictException` | `409 ID_CONFLICT` |
| `UserNotFoundException` | `404 NOT_FOUND` |
| `HttpMediaTypeNotSupportedException` | `400 INVALID_REQUEST` on `/api/admin/users/**`, otherwise `415 INVALID_REQUEST` |
| `AccountClosingException` | `409 ACCOUNT_CLOSING` |
| `UserService.DuplicateUserException` | `409 DUPLICATE_USER` |
| `AuthenticationFailedException` | `401 AUTHENTICATION_FAILED` |
| `AuthenticationRequiredException` (including `SessionReplayException`) | `401 AUTHENTICATION_REQUIRED` |
| `CurrentPasswordInvalidException` | `400 CURRENT_PASSWORD_INVALID` |
| `TooManyAttemptsException` | `429 TOO_MANY_ATTEMPTS` |
| `InvalidImportFileException`, `ImportColumnsInvalidException`, `ImportTooManyRowsException` | `400 IMPORT_FILE_INVALID`, `IMPORT_COLUMNS_INVALID`, `IMPORT_TOO_MANY_ROWS` |
| `ImportAlreadyAppliedException` | `409 IMPORT_ALREADY_APPLIED` |
| `DataAccessException`, `TransactionException` | `409 CATEGORY_NAME_TAKEN` for the named category uniqueness violation, `409 IMPORT_ALREADY_APPLIED` for `uk_catalog_imports_creating_file`, otherwise `500 INTERNAL_ERROR` |

`persistenceFailure` examines the exception cause chain only for SQL state `23505` on three Hibernate constraints: `uk_product_categories_name` (category name collision), `uk_product_images_order` and `uk_catalog_imports_creating_file` (`409 IMPORT_ALREADY_APPLIED`, a concurrent second import of the same creating file). Translation happens after the service transaction has rolled back; it performs no read or retry in the aborted transaction. Other constraints and SQL states stay `500 INTERNAL_ERROR`.

Security exceptions from the chain use its bounded access handler. CORS, bearer and body-limit filters write through ApiErrors directly. RequestCorrelationFilter supplies server correlation and no-store to all responses; framework/container failures reach ApiErrorController.

ApiExceptionHandlerTest proves each mapping, named constraint/state selectivity and unreadable JSON redaction. CatalogControllerTest uses this real advice for strict HTTP shape failures.
The stale-update handler consumes the shared web.StaleUpdateException so catalog and other staff features reuse the same HTTP error contract.

`ApiExceptionHandlerTest` maps each listed failure, including the current-password and throttle failures and Ticket 08's role and not-found failures, to its status and code and proves unreadable JSON is `400` without echoing the body. The auth integration tests cover these errors over real HTTP and PostgreSQL, including captured-log privacy.

It also covers Ticket 14's catalog failures, including the named category uniqueness translation, without echoing row data.


Ticket 15 maps invalid images, image limit and storage outages to IMAGE_INVALID, IMAGE_LIMIT_REACHED and STORAGE_UNAVAILABLE. Multipart size exceptions use IMAGE_INVALID only for POST on the exact UUID-shaped image upload route; all other multipart shape/size errors use INVALID_REQUEST. The product image ordering unique constraint maps to STALE_UPDATE. Inputs and storage diagnostics never enter ordinary error bodies.
Ticket 16 maps DiscountEndedException to 409 DISCOUNT_ENDED and DiscountExceedsPriceException to 409 DISCOUNT_EXCEEDS_PRICE. Both retain the exact three-field correlated envelope without exception details.
Ticket 12 maps five address domain exceptions to bounded INVALID_REQUEST, NOT_FOUND, ID_CONFLICT, ADDRESS_BOOK_FULL and ADDRESS_CHANGE_LIMIT_REACHED responses; field and persistence details remain private.

No submitted values enter responses.
Ticket 21 maps the four catalog import exceptions to IMPORT_FILE_INVALID, IMPORT_COLUMNS_INVALID, IMPORT_TOO_MANY_ROWS (400) and IMPORT_ALREADY_APPLIED (409). In the persistence branch, SQL state `23505` on `uk_catalog_imports_creating_file` (a concurrent second import of the same creating file) is also IMPORT_ALREADY_APPLIED. An oversized import upload stays INVALID_REQUEST, because only the exact image upload route uses IMAGE_INVALID.

Ticket 24 maps `bd.mediwish.cart.CartFullException` to 409 CART_FULL with the bounded three-field envelope. Account cart parsing failures reuse InvalidCatalogException (400 INVALID_REQUEST), unlisted Products CatalogNotFoundException (404 NOT_FOUND) and a closing account AccountClosingException (409 ACCOUNT_CLOSING).

Ticket 25 maps `bd.mediwish.order.CheckoutChangedException` to 409 CHECKOUT_CHANGED and `GuestCheckoutBindingException` to 403 ACCESS_DENIED (the CSRF refusal's code), both with the three-field envelope. `PlacementConflictException` maps to 409 PLACEMENT_CONFLICT through `PlacementConflictBody`, the one envelope with a fourth field: `trackingNumber`, the caller's own Order for that placement. Checkout parsing failures reuse InvalidCatalogException and InvalidAddressException (400 INVALID_REQUEST), a foreign saved address the address NOT_FOUND mapping, and a closing account ACCOUNT_CLOSING.

Ticket 33 maps `bd.mediwish.order.OrderNotFoundException` to 404 NOT_FOUND with the three-field envelope (one handler shared with Ticket 26). Another User's Order, a guest Order, an unknown id and a malformed id all raise it, so their bodies differ only in `requestId`; a bad history `page` reuses InvalidRequestException (400 INVALID_REQUEST). No new code or message.

Ticket 26 reuses the same `OrderNotFoundException` mapping for no Order with the requested Tracking Number on the staff notification status read; the Tracking Number is not echoed. Status parsing failures reuse InvalidRequestException (400 INVALID_REQUEST).

Ticket 30 adds no mapping: guest Order lookups reuse `InvalidRequestException` (`400 INVALID_REQUEST`), `AuthenticationFailedException` (`401 AUTHENTICATION_FAILED`, identical for an unknown Tracking Number, a wrong password and an account Order), `TooManyAttemptsException` (`429 TOO_MANY_ATTEMPTS`) and `AuthenticationRequiredException` (`401 AUTHENTICATION_REQUIRED` for a missing, invalid, expired or revoked access cookie). No new code or message.

Ticket 32 maps `PasswordEmailUnavailableException` to `409 PASSWORD_EMAIL_UNAVAILABLE`. The send otherwise reuses `AuthenticationFailedException` (401), `TooManyAttemptsException` (429), `RecoveryCommandConflictException` (`409 ID_CONFLICT`) and `InvalidRequestException` (400).

Ticket 35: `OwnOrderRefundReviewException` maps to `403 ACCESS_DENIED`, the same body as a wrong-role refusal [OD13]. No new code or message key.

Ticket 51: the shared `error(...)` builder sets `Content-Type: application/json` on the envelope. Previously a caller that accepted only `text/csv` (the report export route) could not be answered, because the body could not be written as CSV and the handled error failed negotiation (a `ServletException` in a MockMvc probe). Every other route already sent JSON, so only that case changes. Only errors built by `error(...)` carry the explicit type: `placementConflict` (extra field) and `unsupportedMedia` build their own `ResponseEntity` and leave the type to negotiation, which neither the export nor any other route needs to override.
