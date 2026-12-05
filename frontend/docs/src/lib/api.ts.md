# `src/lib/api.ts`

Source: [source](<../../../src/lib/api.ts>).

## Purpose and exports

The shared HTTP boundary supports session, user, staff, Admin user, editable-profile and catalog clients. `apiRequest` sends `cache: 'no-store'` and `redirect: 'error'`, bounds the entire operation to 10 seconds and maps transport failures to `REQUEST_FAILED`. `endpoint` resolves paths against the configured API URL, defaulting to `http://127.0.0.1:8080`.

`readJsonResponse` reads at most 16 KiB regardless of Content-Length, cancels larger bodies and rejects malformed JSON. `boundedError` retains only a 1–64 character error code and status. `ApiError.message` is always empty: server messages and diagnostics are never copied to client errors. The module also exports injectable fetch/response/options types and shared record, text and error guards.

`readJsonResponse(response, maxBytes?)` accepts a larger bound for one caller: catalog success responses use 256 KiB for valid 50-item pages, while error bodies keep 16 KiB.

## Error copy

`errorMessageKey` selects externalized English copy for authentication, the current-password check, duplicate identifiers, rate limits and invalid responses. The shared keys are `STALE_UPDATE → staleUpdate`, `ROLE_CHANGE_REFUSED → roleChangeRefused`, `ACCESS_DENIED → accessDenied` and `NOT_FOUND → notFound` (Ticket 08); Ticket 11 adds `ACCOUNT_CLOSING → accountClosing` and `INVALID_REQUEST → checkDetails`; Ticket 14 adds `PRICE_REQUIRED → priceRequired` and `CATEGORY_NAME_TAKEN → categoryNameTaken`. Unknown codes and non-API failures use `genericError`. Registration uses the same `checkDetails` copy for INVALID_REQUEST and names refused fields itself before sending.

## Verification

Session and user tests cover body limits, timeouts, failed response reading and bounded errors. [`tests/profile.test.ts`](../../tests/profile.test.ts.md) checks the profile API boundary; mounted profile tests check stale, closing and duplicate-user copy. No credentials, response bodies or personal data are logged.
[`tests/catalog.test.ts`](../../tests/catalog.test.ts.md) covers the catalog bound without widening the default.

Ticket 15 maps IMAGE_INVALID to imageInvalid, IMAGE_LIMIT_REACHED to imageLimitReached and STORAGE_UNAVAILABLE to storageUnavailable. The existing bounded error object, response limits and operation timeout remain shared.

## Ticket 16

Ticket 16 maps DISCOUNT_ENDED and DISCOUNT_EXCEEDS_PRICE to externalized bounded error copy.

Ticket 12 maps ADDRESS_BOOK_FULL to addressBookFull and ADDRESS_CHANGE_LIMIT_REACHED to addressChangeLimit; shared bounded-error handling is unchanged.

`CURRENT_PASSWORD_INVALID → currentPasswordInvalid` covers the profile's email or mobile change and `TOO_MANY_ATTEMPTS → tooManyAttempts` its rate limit. No response message enters UI state.

Ticket 21 maps `IMPORT_FILE_INVALID → importFileInvalid`, `IMPORT_COLUMNS_INVALID → importColumnsInvalid`, `IMPORT_TOO_MANY_ROWS → importTooManyRows` and `IMPORT_ALREADY_APPLIED → importAlreadyApplied`; `ID_CONFLICT` keeps the generic message.

## Ticket 19 caller cancellation

`apiRequest` now honours a caller's `init.signal`: an already-aborted signal aborts at once, and an `abort` listener (no `AbortSignal.any`) aborts the request's own controller, which also carries the 10-second timeout. The listener is removed when the request settles. A cancelled request rejects with `requestFailure()` (`REQUEST_FAILED`, status 0). Callers that pass no signal behave exactly as before. [`apiErrors.test.ts`](../../tests/apiErrors.test.ts.md) covers it.

## Ticket 20 cache option and per-call timeout

`apiRequest(fetcher, url, init, readResponse, options?)` takes an optional `ApiRequestOptions`: `cache` (`ApiCache`) and `timeoutMs`. The default stays `cache: 'no-store'`, so every existing caller (session, user, profile, addresses, staff, Admin, catalog, search) is unchanged. `{ cache: { revalidate: n } }` opts one GET into Next's server data cache: the request then carries `next: { revalidate: n }` and **no** `cache` property, because Next ignores both, and silently stores nothing, when `no-store` and `revalidate` are combined. Any `cache` or `next` in the caller's `init` is dropped, so only this option decides caching. `timeoutMs` replaces the 10-second operation timeout for one call; the catalog version read uses 2 s, and the storefront's E8 no-store retry uses the time left of the first attempt's deadline. The default is exported as `operationTimeoutMs` (10 000 ms) so that retry can compute its deadline. `redirect: 'error'` and the caller-signal behaviour are unchanged. Only [`storefront.ts`](storefront.ts.md) passes a cache option. [`storefront.test.ts`](../../tests/storefront.test.ts.md) asserts the exact `fetch` init of both forms and that a caller-supplied `cache`/`next` is replaced by `no-store`.
