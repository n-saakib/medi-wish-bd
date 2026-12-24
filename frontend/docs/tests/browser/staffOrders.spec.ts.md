# `tests/browser/staffOrders.spec.ts`

Source: [`../../../tests/browser/staffOrders.spec.ts`](../../../tests/browser/staffOrders.spec.ts)

## Purpose

Ticket 34's staff Order queue and confirmation (`/staff/orders`) against the real frontend build, test API and test database. Cases 01, 14 and 21 run on Chrome and Edge; 02, 11 and 13 are tagged `@chrome-only`.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-34-01, `@smoke` | both | A Customer checks out; a Moderator finds the Order under Placed, opens it and confirms once; Confirmed without a reload, after a reload, in the tabs and API, one history row and one confirmation intent; the Customer sees Confirmed with no staff identity. |
| E2E-34-02 | Chrome | A stale confirm is refused and the page reloads; two sessions confirming at once give one transition and one audit row; one confirmation email, no password. |
| E2E-34-13 | Chrome | The server confirms, the answer is lost, one detail reload shows Confirmed and the went-through alert; a guest Order gets no confirmation event. |
| E2E-34-11 | Chrome | Signed-out, Customer, DeliveryPerson and demoted visitors are kept out of the staff pages and API; a Moderator gets no Admin pages; a restored Moderator confirms once. |
| E2E-34-14 | both | Staff pages show only the delivery snapshot; no Tracking Number, recipient, contact, password or product name in URLs, titles, storage, console or the API log. |
| E2E-34-21 | both | Queue, pager, detail and confirm dialog by keyboard at 375 px; layout at 375 and 1280 px; the stale alert; failed queue and detail loads recover with **Try again**. |

## Data and limits

- The staff queue is global, so each case finds its own Orders by Tracking Number and asserts no total or first row.
- Data is synthetic ([`staffOrdersSupport.ts`](staffOrdersSupport.ts.md)).
- No Tracking Number, Order id, password or recipient is written to a title, log or assertion message.
