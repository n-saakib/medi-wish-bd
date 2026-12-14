# `CancellationRequestSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationRequestSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationRequestSecurityIT.java)

Ticket 43 IT-43-07 (K12, `@cross-03-43`, `@cross-08-43`; tags `integration`, `security`; `OutputCaptureExtension`): the denied-path matrix of `POST /api/staff/orders/{orderId}/cancellation-request` and `.../cancellation-request/notes`, using `CancellationRequestTestApi`.

- No credentials, a signed-out token and a guest access cookie are `401 AUTHENTICATION_REQUIRED`, even with a bad body or an unknown id; Customers (owner and other) and DeliveryPeople (the assignee and another) are `403 ACCESS_DENIED`; the assignee's Returned on a requested Out Order is `403`. Nothing is stored (request, note, Order and outbox rows and the version are unchanged), and each refusal is paired with an accepted request or note (positive control).
- An unknown and a malformed id answer the identical `404` on both routes (only `requestId` differs), as the Ticket 34 detail `404`, and name nothing.
- Demoted Admin and Moderator: the old token is `401`, the new Customer session `403` (a super Admin makes the demotions); a promoted Moderator's new session is accepted; a Moderator who recorded a request and a note and is then demoted leaves the request, notes, version and outbox unchanged and still named as the actor. There is no "disabled account" row: release 1 has no disabled state, a revoked session stands for it.
- Exact bodies: every missing or extra key, type fault, reason fault (lower case, padded, unknown, null) and note fault (blank, over 500 units, control characters except newline, lone surrogate) is `400`; the body is read before the Order (a bad body on an unknown id, an Order without a request and a Delivered Order is `400`, the same valid body `404` or `409 STALE_UPDATE`; a malformed id is `404` before the body shape, unparseable JSON `400`); a second request and a stale version are `409`; a 500-unit note and a note with a newline are accepted.
- Padded body past 16 KiB `400`, `text/plain` and form media `415`, trailing slash `403`, encoded path forms (`%2F`, `..`, `%00`, trailing `%2F`) `400`, on both routes.
- Markup in a request or note is stored and returned literally to staff only; customer, guest and delivery answers (before and after the assignee records Delivered) carry none of the `NON_STAFF_FORBIDDEN_KEYS`, the notes, request ids, actor usernames or reason code, and the customer and guest option reads `REQUESTED`.
- The captured log has the `HTTP response status=` line but no note, Tracking Number, guest password, contact, recipient delivery block, line name, cookie, token or Admin id.

Fix on implementation (2026-12-14): the shared read check listed the delivery page without its required `status` filter (`400`, Ticket 40 contract 4.5); it now lists `READY_FOR_DELIVERY` and `OUT_FOR_DELIVERY`.
