# `ApiLocaleIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ApiLocaleIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ApiLocaleIT.java)

Ticket 65 language rules over real HTTP and PostgreSQL, on one application per class with `app.i18n.default-locale=bn`, a guest lookup limit of 1000 per client and 2 per Tracking Number and client. Only `guestLookupSharesOneLimiterBucket` may look up one guest Order more than twice. 7 tests.

| Test | What it proves |
| --- | --- |
| `everyErrorPathChangesOnlyTheMessage` | IT-65-01 (`contract`): controller validation (`400`), security filter (`401`), role check (`403`), unknown resource (`404`), error page (`400`) and a domain conflict (`409`), each with no header, `bn`, `en`, `fr` and a malformed value: same status, `code`, keys, content type and request-ID pairing, body under 512 bytes; only `message` differs, and the Bangla text is Bengali script and differs from the English one. |
| `untrustedValuesAreAnsweredLikeNoHeaderOrRefused` | IT-65-04 (`security`): odd, oversized (8 KB, 64 KB), injected and repeated `Accept-Language` values, sent over a raw socket, are answered like no header or refused `400`/`431`, never `5xx`; no added header or cookie; the value reaches neither the response nor the log. |
| `dataAndExportsDoNotDependOnTheLanguage` | IT-65-03 (`regression`): a Product, a cart quote (also with `fr` and a malformed value: valid input is `200`), a staff Order, the report summary, the catalog export CSV and XLSX and the report CSV are the same with `bn`, `en` and no header apart from request ID and times; headers and file names match; no Bengali digit. |
| `aMobileIsNormalisedAndAPasswordNever` | IT-65-05 (`security`): a mobile typed in Bengali digits is stored and answered in Latin and collides with either form; either mobile and the username sign in with the exact password; a wrong password and the Latin form of its digits are `401` for each; no mobile or password in the log. |
| `pricesAndPercentDiscountsAreNormalised` | IT-65-05: a price and a percent Discount typed in Bengali digits are stored as Latin and quote the same. |
| `guestLookupSharesOneLimiterBucket` | IT-65-05: a Bengali-digit Tracking Number is the same Order and the same limiter bucket (third lookup `429`); nothing of it in the log. |
| `searchTextKeepsItsDigits` | IT-65-05: search text is not mapped (recorded limitation); a mixed-script query is accepted. |
