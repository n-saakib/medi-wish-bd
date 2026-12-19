# `tests/browser/mostSoldPages.spec.ts`

Source: [`tests/browser/mostSoldPages.spec.ts`](../../../tests/browser/mostSoldPages.spec.ts)

## Purpose

Ticket 49 E2E-49-40, 41, 44, 49 and 50 ([`ticket-49-e2e.md`](../../ticket-49-e2e.md)). Helpers: [`mostSoldSupport.ts`](mostSoldSupport.ts.md). Tags: `@t49 @t49-T5`, plus `@smoke`, `@regression`, `@security`, `@recovery` and `@cross-NN-49`.


- **E2E-49-40**: three Products sized X1 > X2 > X3 (`outrank`) and a forced run; the JavaScript-free server HTML holds `#most-sold` with the three names first; an anonymous visitor sees the row with ranks, Categories and the category bar; Add on the first card fills the cart; the second card opens its Product and Back returns; a reload and a new context show the same list; public and staff lists have parity.
- **E2E-49-41** (`@cross-38-49 @cross-39-49 @cross-41-49 @cross-42-49`): seven Products of the Order lifecycle: Y1 99 units refunded in full, Y2 readied, then revised 99 to 50 while Ready, Y7 placed yesterday count; Y3 unpaid, Y4 returned, Y5 cancelled (99 units each, moved to yesterday after their status is reached, with a positive control that each lies on that Dhaka date) and Y6 placed 31 days ago do not, in the staff list, the public list and `most_sold_products`. Units are the test's own sums plus `99 × padding`.
- **E2E-49-44** (`@security @cross-48-49 @cross-50-49`): Moderator and Admin read the card in homepage order with its freshness line; a Customer and a DeliveryPerson are sent to `/account` and make no Most Sold read; a signed-out visitor goes to sign-in; the Reports totals tiles show what the report route reads for the page's default Last 30 days; the anonymous homepage carries no `units` key with a number (raw HTML, also escaped in a script payload) and no unit-count word in its rendered row (the shared card's `class="unit"` is not a count), no ids, customer data, staff request or Authorization header.
- **E2E-49-49** (`@cross-20-49`): the cached homepage shows a new first Product after the next run, with no manual catalog-version bump.
- **E2E-49-50**: the Reports card states through `page.route`: never calculated, empty, a failed read (in-card alert, no focus, Retry; a failing Retry keeps the alert; a good Retry recovers), a 403 (access-denied message in the card, the summary unaffected), a 401 (sign-in) and both reads failing (the alert is found inside the card).


Written test-first on 2026-12-19. Before the feature each test fails at its first positive control (the Most Sold routes, the homepage row or the Reports card do not exist). Not yet run against the harness.
