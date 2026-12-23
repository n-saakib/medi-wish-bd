# `tests/browser/addresses.spec.ts`

Source: [`../../../tests/browser/addresses.spec.ts`](../../../tests/browser/addresses.spec.ts)

## Purpose

Ticket 12's browser journeys on the Customer's own address book (`/account/addresses`), against the real frontend build, test API and test database. Keyboard, layout, privacy and the main journey run on Chrome and Edge; the other five cases are tagged `@chrome-only`. All carry `@t12` and a sub-ticket tag.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-12-01, 05, 50 (also 02, 03, 04, 07, 15, 71, 77, 93), `@smoke` | both | One Customer: account link to the empty book; first address fixed as default; a short mobile refused with a linked error, nothing sent or stored; exact `POST` body; blank label headed by the Bengali city and kept after reload; HTML-looking text rendered literally; third address added as default; every field edited with spaces normalized; default moved and locked; removing the default names the successor; two equal headings told apart, the chosen one saved unchanged to its own id and later removed (`DELETE ?version=1`); empty state after the last removal; anonymous read `401`. |
| E2E-12-16 | both | Labels, focus ring, modal focus trap, Escape, keyboard default promotion, Remove/Keep and return focus. |
| E2E-12-17, 72 | both | 375 and 1280 px: card layout, no horizontal scroll and 44 px targets with two addresses; then a third with maximum-length unbroken Latin and Bengali values fits its card and dialog. |
| E2E-12-06, 55 | Chrome | A stale save and a stale removal answer `STALE_UPDATE`; **Reload** restores the current values and version. |
| E2E-12-08, 53 | Chrome | An Add refused with `ACCOUNT_CLOSING` closes the dialog and focuses the warning; after reload the book is readable with no commands. |
| E2E-12-20, 65 | Chrome | An allowance used up in another tab refuses an Add, then a refused edit; one focused warning; removal still works and is not counted. |
| E2E-12-60, 54, 57 | Chrome | Lost responses to create, edit and delete: the retry makes no second row or change; the create replays the same id; the lost delete's retry answers a quiet `404` and the default is kept. |
| E2E-12-75, 68 | Chrome | A session revoked through the logout API refuses Save and announces expiry; the next account in the same document sees no draft or saved value. |
| E2E-12-67 | both | Address values, credentials and access tokens stay out of URLs, console, storage, history state and the API log. |

## Data and limits

- Customers and addresses are synthetic ([`addressSupport.ts`](addressSupport.ts.md), [`profileSupport.ts`](profileSupport.ts.md)); accounts and seeded addresses are made through the API.
- Limits used: three addresses; five counted changes a week. The journey spends exactly five. The change-limit case calls `assertAwayFromDhakaPeriodStart`.
- Lost responses are made with a route that commits the command and drops the reply; each hook is removed at the end of its step. Refusal bodies are captured the same way, unchanged.
- Label clearing and field limits are component tests in `tests/AddressBook.test.tsx`, not repeated here.
