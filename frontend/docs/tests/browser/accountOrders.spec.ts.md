# `tests/browser/accountOrders.spec.ts`

Source: [`../../../tests/browser/accountOrders.spec.ts`](../../../tests/browser/accountOrders.spec.ts)

## Purpose

Ticket 33's signed-in Order history and Order details, against the real frontend build, test API and test database.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-33-01, `@smoke` | both | In a Los Angeles browser: only Orders placed while signed in are listed, never guest Orders with the same mobile, even after a mobile change, a new account or tracking; detail keeps the placed snapshot, in Dhaka time, after catalog and address edits. |
| E2E-33-15 | both | Another account's, a guest, an unknown and a malformed id give one Not found; Order data stays out of URLs (an id only as the detail path), titles, storage, console and API log. |
| E2E-33-12 | Chrome | Signed out goes to sign-in (API `401`); a session ended elsewhere leaves no detail on the page. |
| E2E-33-21 | both | Keyboard path through history and detail; targets and overflow at 375 and 1280 px in the list, detail, not-found, failed-load and empty states. |

## Data and limits

Each case makes its own Products, Customers and Orders. No Tracking Number, Order id, password, contact or recipient is printed. Helpers: [`orderHistorySupport.ts`](orderHistorySupport.ts.md), [`cartSupport.ts`](cartSupport.ts.md), [`catalogSupport.ts`](catalogSupport.ts.md).
