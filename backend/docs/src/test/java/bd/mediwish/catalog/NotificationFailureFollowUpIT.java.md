# `NotificationFailureFollowUpIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureFollowUpIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureFollowUpIT.java)

Ticket 52 IT-52-09 (tags `integration`, `contract`, `security`, `concurrency`; AC1, AC2; C17 to C23), with output capture: `POST /api/staff/orders/{orderId}/customer-messages/follow-up` acknowledges only the listed, still-open `FAILED`/`UNKNOWN` pairs, records who and when once, answers `200` with the refreshed per-Order body, and never changes a delivery, the Order or money, or sends. Every post is Bearer only, without a CSRF token; row m (nothing else changes) is asserted inside each row by the `Guard` helper. 13 tests:

- **Recording (a to e, o).** Who and when survive sign-in and restart and delist the Order; a repeat by anyone is a `200` no-op keeping the first record; an unnamed failure stays open and listed; pairs are selected by pair, not time; uncertain and no-contact pairs are acknowledged, sent, pending and absent ones skipped.
- **Race (f).** Two staff together both get `200` and one record.
- **Refusals (g to k).** Owning Customer and assigned DeliveryPerson refused; anonymous, signed-out and expired sessions `401`; a CSRF token without a Bearer is `401`; unknown or malformed Order id `404` as the detail; invalid bodies `400`, non-JSON `415`, oversized as sibling commands; nothing written.
- **Edges (l, n).** With no open failure the answer is the current body, nothing written; a late Accepted after the follow-up keeps the record, while a pair released first is skipped.

Fixture notes: the request window passed to `timed` holds two instants (before and after); each held race resets `ControlledNotificationProviders` first, because the first race's release otherwise lets the second `HOLD` answer at once.
