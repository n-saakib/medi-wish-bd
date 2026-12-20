# `CatalogRequestsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogRequestsTest.java)

## Purpose and test boundary

Ticket 65 U-B8 negative guard for the public catalog search text: `CatalogRequests.query` returns the typed text unchanged, with no Bengali-digit mapping (`Napa ৫০০` stays as typed), keeps `null` as `null` and enforces the 100-character bound (101 characters throw `InvalidCatalogException`). Pure unit test, no context.

## Verification

Passes today; it guards against the digit mapping spreading to free text. Not run against Ticket 65 T4 yet.

Ticket 65 T4: `pagingParametersAreReadByIntegerParseIntWhichAlreadyAcceptsBengaliDigits` pins the recorded behaviour that the `page` and `size` query parameters, read by `Integer.parseInt`, already accept Bengali digits (see [`BengaliDigits`](../../../../../main/java/bd/mediwish/user/BengaliDigits.java.md), "Parsers that already accept Bengali digits").
