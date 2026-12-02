# `tests/browser/searchPages.spec.ts`

Source: [`../../../tests/browser/searchPages.spec.ts`](../../../tests/browser/searchPages.spec.ts)

Ticket 19 T5 page tests for the header search box and the `/search` page on the real jar and the built Next server. Each test asserts the header box is visible before it reads expected values from the API.

- **E2E-19-08** one search form on `/`, `/categories`, a category, a Product and `/search`; typing shows five suggestions in API order with name, generic · Sale Unit and price, then "See all results"; choosing a suggestion opens the Product and "See all results" opens exactly `/search` with seven cards.
- **E2E-19-09** with a paused page clock, a burst of typing sends one POST with the default body to `apiUrl + /api/products/search` and no query string; nothing is sent on load or for one character, and Backspace to one character sends nothing.
- **E2E-19-10** (`@cross-16-19 @cross-15-19`) Enter opens `/search` with the page title, quoted heading, result count, API order and the typed value; cards show Sale Unit, Discounted price, struck price, badge and image, no stock or cart wording, and link to the Product.
- **E2E-19-11** typing on `/search` replaces the results without any navigation.
- **E2E-19-12** category, price and sort selects send the matching body, keep the query and reorder the grid; a sort, a category or a new query returns to page 1.
- **E2E-19-13** Next and Previous are buttons, send `page` 1 and 0, keep the URL exactly `/search`, are absent or disabled at the ends and move focus to the results region.
- **E2E-19-14** a reload repeats the stored request and restores query, selects, page and cards; `/` shows the same query; a new browser context starts with the prompt and no stored search.
- **E2E-19-15** the prompt until two characters (clock-paused, with a 2-letter positive control); loading keeps old results with `aria-busy` and "Searching…"; the empty state links to `/categories` with no hotline; a failed request shows an alert and Try again recovers.
- **E2E-19-16** (`@cross-03-19`) a signed-in Customer's search carries no `Authorization` or cookie, equals the guest body, sets no cookie and keeps them signed in.

Tags: `@t19`, `@t19-T5`, `@t19-ui` (19 tests per project); Dhaka-midnight guard for the Discount in E2E-19-10.

Written test-first on 2026-12-01 before the search route, header box and `/search` page existed; it is expected to fail until Ticket 19 is implemented. It has not been run against a browser yet; see the [Ticket 19 E2E report](../../ticket-19-e2e.md).
