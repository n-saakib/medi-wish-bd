# `tests/browser/deliveryOutcomePages.spec.ts`

Source: [`../../../tests/browser/deliveryOutcomePages.spec.ts`](../../../tests/browser/deliveryOutcomePages.spec.ts)

Ticket 41 T5 page specs ([`ticket-41-e2e.md`](../../ticket-41-e2e.md)):

- **E2E-41-01** (`@regression` and the six cross tags): K checks out in the browser; M readies the Order for D1, who picks it up; D1 opens **To deliver**, the Delivered dialog has no cash field and Back sends nothing, Confirm delivered gives "Marked delivered." and the Order is on no tab after reload; M sees the Delivered chip, History and no outcome control; the staff guest list, K's Orders and the guest view read Delivered with all steps done and no note or assignee; one Delivered row by D1, money, catalog and dispatched snapshot unchanged.
- **E2E-41-02** (`@cross-34-41 @cross-40-41`): D1 records a failed attempt with a note; K sees "Delivery attempt failed" without the note; M finds the Order under Failed delivery, reads the History and last attempt, arranges the retry (D1 preselected) and K sees Out again; D1 sees the Retry chip and previous attempt, then Delivered; the status path and the single note in SQL.
- **E2E-41-03** (`@regression @cross-33-41 @cross-34-41`): an Admin records the return (no note field); chip Returned, History, payment state, no further controls; K sees "Returned" and no tracker; D1 has nothing; money and catalog unchanged.
- **E2E-41-04**: an empty or blank note shows "Write a short note." linked by `aria-describedby` and sends nothing; a 501-character note is `400`; the Order stays out; a valid note is accepted.
- **E2E-41-05** (`@security @cross-08-41 @cross-40-41`): another DeliveryPerson and a Moderator see empty lists and no outcome button; D1 sees Delivered.
- **E2E-41-06** (`@cross-30-41 @cross-33-41`): the tracker's steps, `aria-current` and hidden states for Placed, Confirmed, Ready, Out and Cancelled (account) and Out, Failed and Returned (guest), also after reload; status text in the history list; never the note.

Tags: `@t41`, `@t41-T5`. Written test-first on 2026-12-10.

Ticket 42 (2026-12-10, e2e plan section 12): E2E-41-01 and E2E-41-03 check the Payment summary's chip "COD · not collected" (`paymentChip`) instead of the old disclosure text.
