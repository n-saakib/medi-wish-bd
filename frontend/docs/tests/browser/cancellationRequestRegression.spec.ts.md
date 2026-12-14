# `browser/cancellationRequestRegression.spec.ts`

Source: [`../../../tests/browser/cancellationRequestRegression.spec.ts`](../../../tests/browser/cancellationRequestRegression.spec.ts)

Ticket 43 T6 regression, security and recovery specs. Every refusal is paired with a positive control, and R1 (`r1Fingerprint`) is compared before and after a request or a note. No Tracking Number, id, password, recipient, product or note is written to a title or a message.

- **E2E-43-12** DeliveryPerson card races with staff (`@regression`, `@cross-40-43`, `@cross-41-43`). (a) D1's card for Out Order P is open and a Moderator records a request: D1's stale **Delivered** is refused with `delivery.changed` and no Delivered row, the card refreshes to the "Cancel requested" chip, the warning and a secondary **Delivered**, and the second press answers `200` with the request recording outcome `DELIVERED`. (b) P2 is Out with a request and an Admin records Returned from Out: D1's **Delivered** says "already updated", P2 leaves the list and stays Returned.
- **E2E-43-13** Double submit and lost answers (`@recovery`). A held double press of **Save request** sends one command and leaves one request row at one version step; a lost request answer reloads showing the card and `wentThrough`, and a lost coordination-note answer reloads showing the note and `noteWentThrough`, each with one POST, one row and R1 unchanged.
- **E2E-43-14** Notes stay private (`@security`). A markup-payload request note and coordination note on a Customer's and a guest's Out Order show as literal text on the staff page only; the Customer, guest and D1 pages and answers hold no note, reason text or actor and no request key. No note, reason text, product name, recipient name, mobile, address, Tracking Number or guest password reaches a URL, title, stored text, console line or the `test-api.log` slice after the offset; every Order answer is `no-store`; the log's `200` line for the request is the positive control.

Tags: `@t43`, `@t43-T6`. Written test-first on 2026-12-14 ([`ticket-43-e2e.md`](../../ticket-43-e2e.md)); each case fails at its first positive control until the Ticket 43 implementation lands.
