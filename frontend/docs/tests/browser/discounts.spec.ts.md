# `tests/browser/discounts.spec.ts`

Source: [`../../../tests/browser/discounts.spec.ts`](../../../tests/browser/discounts.spec.ts)

## Purpose

Ticket 16's **Discounts** page (`/staff/discounts`) and its effect on the staff Product pages, in the real browser against the packaged API and PostgreSQL.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-16-09 | Chrome | Visitors and Customers are redirected before any discount request; an Admin opens Discounts from the staff home; a Moderator has no link and is refused. |
| E2E-16-10, `@smoke` | both | Keyboard Category discount after one empty save; row, counts and reload; dialog focus trap and return; price and history for the Admin, read-only for a Moderator; the API log holds no name, value, password or token. |
| E2E-16-11 | both | A scope switch forgets the picked Product; a scheduled flat discount is moved to today; a started one has a fixed target and start; one winner between a flat and a percentage discount through edit and End now; End now asks, sends once, and leaves the selling price. |
| E2E-16-12 | Chrome | A lost update and a lost End are retried with the same body and change the version once. |
| E2E-16-12 | Chrome | A held Save and a held End each send one request, whatever else is pressed. |
| E2E-16-10 | both | List and dialog at 375 px, a 375×400 keyboard-open viewport and 1280 px. |

## Data and limits

The list is shared and paged, so rows are found by paging and each list read is awaited until it is rendered. A `401` retry of the same request is allowed once (test access tokens are short-lived). Every test refuses to start within the minutes around Asia/Dhaka midnight. Helpers: [`discountSupport.ts`](discountSupport.ts.md), [`catalogSupport.ts`](catalogSupport.ts.md). Money, date and version rules are proved by backend tests; obsolete search and list responses by component tests.
