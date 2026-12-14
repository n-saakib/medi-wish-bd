# `OrderRevisionSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderRevisionSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderRevisionSecurityIT.java)

Ticket 39 IT-39-05 (tags `integration`, `security`; `OutputCaptureExtension`): the revision denied-path matrix.

- No credentials is `401` even with a bad body; a signed-out session `401`; Customers and DeliveryPeople, including the assignee of a Ready Order, `403`.
- An unknown and a malformed id answer the identical `404` and name nothing; customers and guests have no revision route.
- Demoted Admin and Moderator: old token `401`, new session `403` (a super Admin makes the demotions); a Moderator who revised and is then demoted leaves the record, version, notice and staff entry unchanged.
- Exact body: every missing or extra key (including `saleUnit`, `discount`, `deliveryFee`), type fault, bound (line 1..50, quantity 0..98, 1..50 changes, repeated line) and note rule fault (blank, over 500 units, control characters except newline, lone surrogate; a repeated JSON key is not tested: it follows the shared mapper, last value wins and is then validated, as every sibling staff command; strict duplicate detection was never required) is `400`, and a bad body on an Out or Delivered three-pack Order is `400` while the same valid reduction is `409` (one cause); a 500-unit note and a note with a newline are accepted.
- Oversized body (padded past 16 KiB) `400`, `text/plain` `415`, trailing slash `403`, encoded path forms `400`.
- Markup in a note is literal and staff-only; customer and guest reads name no actor, note, request id or revision list.
- The captured log has the status line but no note, Tracking Number, guest password, contact, recipient delivery block, line name, cookie, token or Admin id; the accepted account and guest revisions are asserted `200`.
