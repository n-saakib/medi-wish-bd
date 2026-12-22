# `tests/browser/homeOffersA11y.spec.ts`

Source: [`../../../tests/browser/homeOffersA11y.spec.ts`](../../../tests/browser/homeOffersA11y.spec.ts)

Ticket 18 T7 accessibility and layout checks. One `beforeAll` resets offers and creates five offers (one image with alt text, one without, one long name); the tests only read it.

- **E2E-18-16**: Tab reaches each Offers card once, in order — its name link, then its **Add** button (Ticket 23) — each with the amber focus ring, after the category tiles; image links are `aria-hidden` and `tabindex="-1"`; Enter opens the Product; the only buttons are one `Add {name} to cart` per card, no field, no cart or checkout link, no stock or `add to cart` wording; only the five Product links, two per card.
- **E2E-18-17**: one h1; headings `Medi Wish`, `Categories`, `Offers`; one region named Offers with id `offers`; every Offers image has a non-empty alt or label (read as attributes, because the image link is `aria-hidden`); the uploaded alt text is used; every link is at least 44 px tall.
- **E2E-18-18**: at 320, 375, 768 and 1280 px, no horizontal page scroll, only the category bar scrolls, every card fits, and the first row has 2, 2, 3 and 5 columns.

Tags: `@t18`, `@t18-T7`, `@t18-ui`. Written test-first.

Ticket 49 (Most Sold), written test-first on 2026-12-19. See [`ticket-49-e2e.md`](../../ticket-49-e2e.md). E2E-18-17 allows one more `H2 Most Sold` after the Offers heading when the shared schema holds a ranking; the five Offers headings and their order are unchanged.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
