# `BoundedCorsFilterTest.java`

Source: [`src/test/java/bd/mediwish/web/BoundedCorsFilterTest.java`](../../../../../../../src/test/java/bd/mediwish/web/BoundedCorsFilterTest.java)

## Purpose

Unit test of `BoundedCorsFilter`: a disallowed origin gets the bounded `ACCESS_DENIED` envelope instead of Spring's text; an allowed origin continues with credentialed CORS headers; an allowed preflight is answered without reaching the application.

## Verification

3 tests.

Verified 2026-09-27 on `ed1e006`: `./mvnw.cmd -o verify` passed 171 unit and 109 integration tests (1 expected compatibility skip); `./mvnw.cmd -o -Pcompatibility verify` passed 171 and 109 with no skip.

Ticket 22 asserts that an allowed-origin response carries `Access-Control-Expose-Headers: Content-Disposition`. Verified 2026-11-30 on working changes over `00accb4`: `.\mvnw.cmd -o test`, with the ticket `pom.xml` and no dependency pins, passed all 1,100 unit tests (61 for Ticket 22; 0 failures, errors or skips); focused catalog integration `CatalogRegressionIT,StaffCatalogIT` passed 8 tests with the export service in the application context before the review fixes.
