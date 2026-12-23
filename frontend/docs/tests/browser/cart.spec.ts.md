# `tests/browser/cart.spec.ts`

Source: [`../../../tests/browser/cart.spec.ts`](../../../tests/browser/cart.spec.ts)

## Purpose

The guest cart on the four purchasing surfaces, the header link and `/cart` against the built Next server, the packaged API and PostgreSQL.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-23-01, 23-02, 23-07, 23-09, `@smoke` | both | Add on a home offer, a category card, a search result and the Product page; `/cart` equals the API quote and sends no credential; steppers follow on every card; edits and a removal persist across reloads; a box is priced per box. |
| E2E-23-09, R-4 | both | An empty `/cart` sends no quote, its server HTML is `noindex`; a separately opened tab starts empty and no cart cookie exists. |
| E2E-23-03, 23-04, 23-10 | Chrome | Returning to an open `/cart` shows a changed price once and a deactivated Product as unavailable with only Remove. |
| E2E-23-06, R-3 | Chrome | A slow quote shows loading; a failed one is an alert without prices; Try again by keyboard restores them. |
| E2E-23-09 keyboard | both | Add, steppers and Remove by keyboard on every surface; focus moves to the next control, the previous one or the empty heading. |
| R-3 layout | both | A real double-click on Add leaves 1; header "Cart" text; 44 px targets at 320 px; `/cart` summary below the lines at 320 px and beside them at 1280 px. |

## Data and limits

- Each case seeds its own Products; names start with a random word. No Product id, name or request body goes to a title or log.
- The quote failures are network failures injected for this page only.
- Totals and quote rules are component and backend tests.
- Helpers: [`cartSupport.ts`](cartSupport.ts.md).
