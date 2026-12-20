# `ApiLocaleIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ApiLocaleIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ApiLocaleIT.java)

Ticket 65 IT-65-01 (tags `integration`, `contract`; AC3, narrowed; @cross-03-65, @cross-14-65, @cross-25-65). The application runs with `app.i18n.default-locale=bn`. 3 tests:

- **Bangla bundle.** `messages_bn.properties` holds Bangla (Bengali script) text that differs from the English text for `INVALID_REQUEST`, `AUTHENTICATION_REQUIRED`, `ACCESS_DENIED`, `NOT_FOUND` and `PLACEMENT_CONFLICT`.
- **Every error path, every locale.** Controller validation (`400`), the security filter (`401`), a role check (`403`), an unknown resource (`404`), the error page (`400` on a malformed path) and a domain conflict (`409 PLACEMENT_CONFLICT`) are each sent with no `Accept-Language`, `bn`, `en`, `fr` and a malformed value. Status, `code`, the key set, `Content-Type: application/json` and the `X-Request-ID`/`requestId` pairing are the same in every locale and the body is under 512 bytes; `message` is the Bangla bundle value for absent, `bn`, `fr` and malformed headers and the English value for `en`.
- **Positive control.** A valid cart quote is `200` under every header.

Passing since Ticket 65 T4 added `messages_bn.properties` and the `Accept-Language` resolution in `ApiErrors`.
