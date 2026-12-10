# `DeliveryOutcomeSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeSecurityIT.java)

Ticket 41 IT-41-05 (tags `integration`, `security`; `OutputCaptureExtension`): the denied-path matrix for the five new routes.

- No Bearer or a signed-out session `401`; Customer `403` everywhere; DeliveryPeople (assignee included) `403` on the staff routes; the guest access cookie alone `401`.
- Non-assignee DeliveryPerson, Moderator and Admin, an unknown and a malformed id: identical `404` bodies on delivered and failed; the staff routes' `404` equals the Ticket 34 detail `404`; a demoted assignee's old token `401`.
- Exact bodies and the note rule (empty, blank, 501 units, control characters incl. tab and CR, lone surrogate, non-string, missing, extra keys, bad version, malformed `deliveryPersonId`) `400`; oversized body, `text/plain`, trailing slash and encoded path forms as Ticket 40; a 500-unit note with an astral character is accepted.
- Markup in a note is stored and shown literally to staff and the assignee, never to the customer.
- The captured log has the status line but no note, Tracking Number, contact, address, line name or token.
