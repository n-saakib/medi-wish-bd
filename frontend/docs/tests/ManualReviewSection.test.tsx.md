# `tests/ManualReviewSection.test.tsx`

Source: [`tests/ManualReviewSection.test.tsx`](../../tests/ManualReviewSection.test.tsx)

Ticket 37 U-F3 component tests of [`ManualReviewSection`](../src/staffOrders/ManualReviewSection.tsx.md) inside `StaffOrderDetail`, with the fake session and a mocked `showModal`: Approve secondary beside Confirm order and primary on a Confirmed Order; the approve dialog (no note field; Keep reviewing and Escape send nothing and return focus); a single approve with the loaded version; refused reasons (whitespace only, 501 units after strip, a tab) with focus and no request, and an accepted 500-unit reason sent stripped (the strip and UTF-16 length rules are tested in [`noteText.test.ts`](noteText.test.ts.md)); reject success with Cancelled, Rejected and the reason in History; `400` keeps the dialog; a `409` to reject stale; lost answers (this user's approval or rejection went through, someone else's decision or another decision is stale; an unreadable answer is judged like a lost one); a failed approve that left the review pending with Try again; `404`; `403`; while a reject answer is held, Escape (cancel prevented), a browser `close` (reopened) and a second submit are ignored, one request is sent and the outcome is shown once it answers.

## Ticket 40

Approve is secondary beside Mark ready on a Confirmed Order and primary on a pending Ready Order, beside the secondary **Change delivery person**.

## Ticket 41

History entries of the fixtures carry `note: null` (the staff detail contract), and the reason checks use `noteProblem` from [`noteText.ts`](../src/lib/noteText.ts.md).

## Ticket 52

`mount` answers the page's customer-messages read with an Order without messages and keeps it out of `requests`, so the request lists below are unchanged by the new section.

## Ticket 38

History fixtures carry `byCustomer: false`.


## Ticket 39

A revised pending Order's card reads **Approve contents v2**; an unrevised one reads **Approve**.
