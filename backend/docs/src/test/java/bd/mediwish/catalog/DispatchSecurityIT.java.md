# `DispatchSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchSecurityIT.java)

Ticket 40 IT-40-05 (tags `integration`, `security`; K7, K12, K16, K17; AC3, AC4, AC6), the single owner of the dispatch denied-path matrix. Every refusal writes nothing and is followed by an accepted command (positive control). 4 tests:

- **Route-level refusals.** No Bearer and a signed-out session are `401` on all five routes; a Customer is `403` everywhere; a DeliveryPerson is `403` on the delivery-people read, `ready`, `assignment` and the staff queue and detail; a guest access cookie alone is `401`; never-assigned Moderators and Admins see empty delivery lists and get pickup `404` (`assertEveryRoute`, `assertStaffRoutes`).
- **Identical 404s.** Another person's Order, an unknown id, a malformed id and an upper-cased real id give the same pickup `404` body (request id aside) without the Order id; staff `ready`/`assignment` 404s match the Ticket 34 detail 404.
- **Bodies and paths (K16).** Missing, wrongly typed, negative, fractional, non-JSON or extra-key bodies and non-canonical `deliveryPersonId` forms are `400 INVALID_REQUEST`; an oversized body is `400`, `text/plain` is `415`; a trailing slash is `403` and encoded-slash, dot-segment and NUL path forms are `400` (sent raw, unnormalized).
- **Logs (K17).** Captured output after refused and accepted commands holds no Tracking Number, recipient mobile or email, delivery address, line name or token.
