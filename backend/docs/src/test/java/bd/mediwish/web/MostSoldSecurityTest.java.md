# `MostSoldSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/MostSoldSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/MostSoldSecurityTest.java)

Ticket 49 U-B4 (UT-49-03), written test-first: the two Most Sold routes through the production filter chain without PostgreSQL, using mocked current-user resolution and a probe controller. `GET /api/most-sold-products` is anonymous (an invalid Bearer header and any query string are ignored; no-store, correlation, no cookie) and other methods are `403` without CSRF; `GET /api/staff/most-sold` reaches the handler for Admin and Moderator only (`401` without a valid token, `403` for Customer and DeliveryPerson); other methods on both routes are `403` without a CSRF token and `401` with one; slash and segment variants stay `401` even for an Admin; nothing reaches the handler before authorization. A matcher case pins `STAFF_MOST_SOLD_READS` and `PUBLIC_CATALOG_READS` to exactly their GET routes.
