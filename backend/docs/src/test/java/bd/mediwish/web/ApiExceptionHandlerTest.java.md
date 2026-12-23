# `ApiExceptionHandlerTest.java`

Source: [ApiExceptionHandlerTest.java](../../../../../../../src/test/java/bd/mediwish/web/ApiExceptionHandlerTest.java)

## Purpose

Standalone MockMvc test of `ApiExceptionHandler` with `RequestCorrelationFilter`: each domain failure maps to its bounded `ApiError` status and code, and no private value reaches the response.

## Verification

- `mapsEachDomainFailureToItsBoundedError` covers the authentication, user, profile, address, catalog, discount, import, image, storage and persistence failures. Named unique violations translate (category name, import file, image order); another constraint or SQL state stays `INTERNAL_ERROR`. Every answer is `application/json` with a server request ID, also for a caller that accepts only `text/csv` (Ticket 51 U-B9).
- Unreadable JSON is `INVALID_REQUEST` without echoing the body. Unsupported media keeps `415` on existing routes and is `400` on administrative User commands.
- An oversized upload is `IMAGE_INVALID` only for `POST` on the exact image upload route. Other methods, a non-UUID id, the profile route, both catalog import routes and any other multipart failure are `INVALID_REQUEST`.

The English and Bengali texts are covered by `ApiErrorsTest`.
