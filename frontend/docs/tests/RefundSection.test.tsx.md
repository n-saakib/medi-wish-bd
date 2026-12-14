# `tests/RefundSection.test.tsx`

Source: [`tests/RefundSection.test.tsx`](../../tests/RefundSection.test.tsx)

Ticket 35 U-F4 for [`RefundSection`](../src/staffOrders/RefundSection.tsx.md) through `StaffOrderDetail`: absence without cash or requests, the totals, a request that outlived a void (Review refund secondary beside the one primary Record cash collected; Approve disabled with its reject-only hint), the pending request with one primary (secondary beside a header primary), earlier requests behind one disclosure with the short source words and each decision line ahead of its staff reason, a deleted decider shown as Staff, the own-order line and no button, the dialog's empty start (nothing chosen, no Amount, disabled primary), the prefill rule (excess requests only), the `minApproval` floor hint and disabled primary, the cap, the includes-excess hint, the reject hint only above one paisa, the reason hint per decision, required reasons, Close and Escape, the approve and reject bodies, one request in flight, `409`/`404`, kept dialogs after `400`/`403` and an unchanged reload, and the A9 lost-answer matrix (same user and outcome, another outcome, another amount, another user, a deleted user, a withdrawn or missing entry, a `503`).

Merge with Ticket 38 (2026-12-13): the history fixture entries carry `byCustomer: false`, which the staff detail projection requires.

## Ticket 36

U-F4 for **Record refund sent**: button visibility and primary rule, own-order line, dialog prefill, date limits, floor and full-amount hints, required note and the rest-closes line, field alerts (amount, date, reference, note), the exact five-key body and polite notice, evidence and note lines, double-press and in-flight inertness, Close and Escape focus return, `400` and `403` keeping the dialog, `409` and `404`, the A8 lost-answer matrix (same record, another recorder, deleted recorder, amount, date, reference or entry) and a `503`, an earlier completed item showing the amount sent, and the review hint using the unreturned excess (D12). The Date clock is faked to 14 Dec 2026 (Dhaka). Existing cases carry `refund: null` and the A5 `minApproval` of an approved entry.
