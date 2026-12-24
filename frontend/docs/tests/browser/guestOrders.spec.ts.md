# `tests/browser/guestOrders.spec.ts`

Source: [`../../../tests/browser/guestOrders.spec.ts`](../../../tests/browser/guestOrders.spec.ts)

## Purpose

Tickets 44 and 45 in the real browser: the staff **Guest orders** search and detail, and guest password regeneration with its effect on the guest's access, against the real frontend build, test API and test database.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-44-01, `@smoke` | both | Entry from `/staff`; search by mobile (`+880` form), by lower-case Tracking Number and by a mismatched pair; account Orders never listed; detail with stored lines and totals, no credential or profile link; filters lost on reload; mobile and Tracking Number in no URL, title, storage, console or API log. |
| E2E-44-21 | both | Keyboard search, pager focus, Clear and row link at 375 px; targets and overflow at phone and wide widths in every state. |
| E2E-45-01, `@smoke` | both | A Moderator verifies the caller and regenerates once; one audit row and a new version only; the open guest access is refused while another guest's Order still reads; old password refused, new one opens. |
| E2E-45-10 | both | Done, Escape, reload and Back lose the new password; it is in no URL, title, console, storage, history state, later answer, table or API log; only the audit table holds the staff note. |
| E2E-45-11 | Chrome | Signed-out, Customer and DeliveryPerson are turned away; a Moderator demoted with search and dialog open is signed out by the next action of each tab; the restored role works again. |
| E2E-45-21 | both | Verification dialog and secret panel by keyboard (focus trap, Escape, linked errors); targets and fit at phone and wide widths. |

## Data and limits

- The guest list is global, so exact rows are asserted only under a fresh mobile or Tracking Number.
- A Tracking Number allows five guest lookups per client in ten minutes; cases that open an Order count them.
- No Tracking Number, mobile, password, note or recipient is printed. Helpers: [`guestOrdersSupport.ts`](guestOrdersSupport.ts.md), [`guestPasswordSupport.ts`](guestPasswordSupport.ts.md), [`guestTrackingSupport.ts`](guestTrackingSupport.ts.md).
