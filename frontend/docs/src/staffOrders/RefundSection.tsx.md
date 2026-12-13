# `src/staffOrders/RefundSection.tsx`

Source: [`src/staffOrders/RefundSection.tsx`](../../../src/staffOrders/RefundSection.tsx)

## Purpose and behavior

Ticket 35 (implementation plan 8.2, A3, A7, A9): the **Refund** section of the staff Order detail, rendered by [`StaffOrderDetail`](StaffOrderDetail.tsx.md) after the Payment disclosure. It never records that money was sent (Ticket 36).

- Shown once `collected` is above zero or any request exists. Three total rows (Completed refunds, Open refund, Refundable now), then the latest request: a chip (To review warn, Approved info, Rejected danger, Withdrawn plain), the source (Customer request or Excess cash), "Requested ৳X · {time}", the customer's reason and, once decided, "Approved ৳X by {actor} · {time}" or "Rejected by {actor} · {time}" with the staff reason. Earlier requests sit behind one closed `<details>` ("Earlier requests (n)") as plain lines that use the short source words (Customer, Excess), so the chip and source text are never repeated.
- **Review refund** appears only for a pending request on an Order that is not the viewer's own and while the page is not reloading; it is primary only when the page has no other primary action. For the Order's own customer (A7 `ownOrder`) the section says "Another staff member must decide refunds on your own order." and offers nothing (OD13).
- `ReviewDialog`: a **Decision** fieldset with Approve and Reject, none chosen at first. Approve adds **Amount (৳)** (prefilled only for an excess-cash request, empty for a customer request) with the hints "Up to ৳cap", "At least ৳X, the excess cash" when `minApproval` is above one paisa (else, for a customer request over cash with excess, "Includes ৳X excess cash") and inline errors from `refundAmountProblem`. A required **Reason** appears once a choice is made, with "Staff only." for Approve and "The customer will see this reason." for Reject, then the note "An approval is final and blocks voiding this cash until the refund is recorded." or, for Reject while `minApproval` is above one paisa, "Rejecting opens a separate request for the ৳X excess cash." The one primary reads Approve, "Approve ৳X" or "Reject request"; Approve is disabled until the amount is within `minApproval` and the cap, and neither needs a reason to be enabled (a missing reason is an alert on submit).
- `send` is the A9 rule: `200` is the outcome (`refundApproved` or `refundRejected`); `404` is not found; `409` always closes, rereads and shows stale (or the reread's failure with **Try again**); `400` and other certain failures (such as the `403` for the Order's own customer) keep the dialog and its inputs; an uncertain failure (network, unreadable answer, 5xx) rereads once: an unchanged version keeps the failure, this user's decision of the same outcome (and amount) on the same entry id is `refundWentThrough` ("Your decision went through."), anything else is stale. A review is never resent.

## Verification

[`tests/RefundSection.test.tsx`](../../tests/RefundSection.test.tsx.md) (Ticket 35 U-F4); browser specs `refunds*.spec.ts` ([ticket-35-e2e.md](../../ticket-35-e2e.md)).
