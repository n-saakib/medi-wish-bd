# `CatalogRequestsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogRequestsTest.java)

`CatalogRequests` parsers as a pure unit test. The public search text comes back as typed, without Bengali-digit mapping (`Napa ৫০০`), absent or empty stays so, 100 characters are accepted and 101 refused (Ticket 65 U-B8). The `page` and `size` parameters, read by `Integer.parseInt`, already accept Bengali digits; this pins that so a change is deliberate (see [`BengaliDigits`](../../../../../main/java/bd/mediwish/user/BengaliDigits.java.md), "Parsers that already accept Bengali digits").
