# `PublicCatalogIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCatalogIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCatalogIT.java)

## Purpose

The anonymous storefront reads (`GET /api/categories`, `GET /api/categories/{id}/products?page=n`, `GET /api/products/{id}` and its `/price`) over real HTTP and PostgreSQL in a run-owned schema (Tickets 17 and 68). Tags: `integration`, `security`, `regression`. Eight tests:

- listable categories: only active ones with an active priced Product, in `lower(name), id` order, equal for anonymous, Admin and invalid-bearer readers;
- category pages: 24 exact cards in name-then-id order, markup returned as the stored string, and every other page form is `404`;
- empty active categories have only page 0; inactive, unknown and malformed ids are `404`;
- details: exact keys, ordered images, MRP and savings, markup in every text field, price equal to the price route, upper-case ids accepted;
- inactive, unpriced, unknown, malformed and oversized Product ids share one bounded `404`, with nothing echoed or logged;
- deactivation closes every purchase path, while a Product in an inactive Category stays readable;
- readers overlapping repeated deactivation always see one consistent snapshot;
- statement counts do not grow with cards, images or listable categories.

The shared harness checks `Cache-Control: no-store` and a generated `X-Request-ID`; `read` adds the JSON type and no `Set-Cookie`. The static fixture and shape helpers are shared with the other public suites. Method and route refusals are in `RouteAccessIT`.
