# `tests/DispatchSection.test.tsx`

Source: [`tests/DispatchSection.test.tsx`](../../tests/DispatchSection.test.tsx)

## Purpose

Ticket 40 U-F3 component tests of [`DispatchSection`](../src/staffOrders/DispatchSection.tsx.md) inside `StaffOrderDetail`, with the fake session and a mocked `showModal`: Not assigned and card placement on a Confirmed Order; the required labelled picker with its placeholder; no request without a choice; Back and Escape return focus; the empty-list text; one ready request with the version and person, the polite notice, heading focus, brand chip and History line; `409` stale; lost answers (went through, someone else, still Confirmed); the ineligible warning, the change dialog without the current assignee and its notice and History line; a repeated change that clears the status when it starts, then announces and focuses the heading again; a lost change that went through; Out for delivery with a former user; no card on a Placed Order.

## Ticket 41 (U-F4)

Failed delivery header actions and chips; no outcome controls on Out, Delivered or Returned; the retry dialog (preselected eligible assignee, all eligible people, one `{version, deliveryPersonId}` request, notice, History lines); the ineligible warning with no preselect; Back and Escape focus return; the return dialog with no field (one `{version}` request, notice); the 409 and lost-answer matrix for retry and return; the ineligible Out assignee's warning and **Record failed attempt** (hint, the dialog described by the hint before and during an error, inline required error with `aria-describedby` and no request, stripped note sent, `400` keeps the dialog, lost answers).

## Ticket 52

`mount` answers the page's customer-messages read with an Order without messages and keeps it out of `requests`, so the request lists below are unchanged by the new section.

## Ticket 42

A Delivered Order now offers one page button, **Record cash collected**; Returned and Out for delivery Orders still offer none.
## Ticket 38

History fixtures carry `byCustomer`; the header and card button lists include **Cancel order**.


## Ticket 39

The header button lists include **Reduce or remove** before **Cancel order**.

## Ticket 43

C18 pins widened, not weakened: the page buttons on Failed Orders are `['Arrange retry', 'Record return', 'Record cancellation request']`, on Out Orders `['Record cancellation request']`, and on Out with an ineligible assignee the header holds only **Record cancellation request** beside the card's **Record failed attempt**.
