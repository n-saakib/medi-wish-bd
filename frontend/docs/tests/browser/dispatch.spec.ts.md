# `tests/browser/dispatch.spec.ts`

Source: [`../../../tests/browser/dispatch.spec.ts`](../../../tests/browser/dispatch.spec.ts)

## Purpose

Ticket 40's dispatch flow (Mark ready, the delivery person, pickup on `/delivery`) against the real jar, PostgreSQL and the built Next server. The main journey and the keyboard case run on Chrome and Edge; the other three are tagged `@chrome-only`.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-40-01, `@smoke` | both | Staff mark Orders ready with a delivery person who picks them up; Customer, guest and staff see the new status; the delivery person sees only delivery data; another delivery person's pickup is 404; status rows, one notice, money unchanged. |
| E2E-40-02 (with E2E-40-15, E2E-37-16) | Chrome | An unapproved Order cannot be picked up; new contents need a new approval; the first approval stays in History; the dispatched revision equals the approved one. |
| E2E-40-03 | Chrome | Only the assignee sees a delivery, ready or out; another delivery person, a Moderator, a Customer and a signed-out visitor are kept out; delivery people stay out of the staff pages. |
| E2E-40-11 | Chrome | A pickup on a page opened before a reassignment answers 404; the new assignee picks up once and History shows the change. |
| E2E-40-21 | both | Mark ready, the assignee card and My deliveries by keyboard at 375 px, layout at 375 and 1280 px, empty and failed list states, and customer and guest status text. |

## Data and limits

- Staff queues are global, so Orders are named by Tracking Number; each DeliveryPerson is fresh, so its list is asserted exactly.
- Fixtures come from [`dispatchSupport.ts`](dispatchSupport.ts.md). No bare reload or `goto`: helpers wait for the network first.
- These are long journeys (timeouts of 6 to 7 minutes); run them without other load.
