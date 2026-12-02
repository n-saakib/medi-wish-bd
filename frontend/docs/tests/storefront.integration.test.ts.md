# `tests/storefront.integration.test.ts`

Source: [`../../tests/storefront.integration.test.ts`](../../tests/storefront.integration.test.ts)

Fixture-free Ticket 17 adapter integration against the real backend. It requires `MEDI_WISH_API_URL` and constructs the production `createStorefrontClient` with that base URL. It checks that categories returns a non-null public category-list projection and validates every `{id, name}` category when present; the isolated test schema may have no category rows. It also checks that unknown Product, malformed Product and unknown category reads map the API's correlated `NOT_FOUND` responses to `null`.

Ticket 18 FI-01 reads `GET /api/discounted-products` through the production client's `discountedProducts()` and requires it to resolve to an array (the projector throws on any body outside the contract); any returned card must have a public UUID and a non-null `price.discount`. Because this suite is fixture-free, the fresh schema has no Discounts, so FI-01 in practice covers only the anonymous route and the empty `{"items":[]}` envelope; the card projector is not exercised here. The populated path is proven elsewhere: browser case E2E-18-05 renders real offer cards on the homepage through this projector, E2E-18-01 checks the raw API body with one discounted card, and the backend `PublicDiscountedProductsIT` proves selection on the database. Seeding an actor, Product and Discount here would need registration, a role grant through `psql`, sign-in and four staff commands, so it was not added.

The browser harness starts the isolated API for this project. Run it with `browser.ps1 -Suite integration -Label t5-integration`; no category, Product or account fixtures are created.
