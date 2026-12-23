# `tests/browser/search.spec.ts`

Source: [`../../../tests/browser/search.spec.ts`](../../../tests/browser/search.spec.ts)

## Purpose

The header search box and the `/search` page against the built Next server, the packaged API and PostgreSQL.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-19-08, 19-10, 19-23, `@smoke` | both | One box on every store page; five suggestions in API order; a choice, See all results and Enter; heading, count and cards with price, Discount, image and one Add; under 30 s from Enter to the rejected short query. |
| E2E-19-11 to 19-14 | both | Typing replaces results; filters, sort and pages keep the query out of the address and survive a reload; a new context starts empty. |
| E2E-19-19 | both | The search text is in no URL, console line, cookie, other storage entry, history state or API log. |
| E2E-19-28, 19-16 | both | A signed-in Customer searches without credentials; sign-out forgets the search. |
| E2E-19-22, 19-24 keyboard | both | Arrow keys, Enter, Escape, Tab, focus rings and keyboard sort. |
| E2E-19-24, 19-25 layout | both | No sideways scroll, 44 px targets and placement; one case at 375 px and one at 1280 px. |
| E2E-19-20 | Chrome | Markup in a Product name and in a query stays text. |

## Data and limits

- Queries are random words and never appear in a title. Cases wait out Dhaka midnight.
- The keyboard and layout cases share 25 Products seeded in `beforeAll`.
- Time limit 180 s for the results, privacy and seeding steps.
- Ranking, typo tolerance, request validation and resource limits are backend tests.
- Helpers: [`searchSupport.ts`](searchSupport.ts.md), [`catalogSupport.ts`](catalogSupport.ts.md).
