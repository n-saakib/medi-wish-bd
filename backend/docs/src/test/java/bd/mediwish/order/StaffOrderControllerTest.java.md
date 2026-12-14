# `StaffOrderControllerTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderControllerTest.java)

Ticket 34 U-B5 for [`StaffOrderController`](../../../../../main/java/bd/mediwish/order/StaffOrderController.java.md) through `WebTestFixtures.catalogMvc` with a mocked service: the queue, detail and confirm answer the exact contract JSON with `no-store`; a bad query or body is `400 INVALID_REQUEST` and `text/plain` is `415` before the service is called; a malformed id and an absent Order give the same `404 NOT_FOUND`; a refused confirm is `409 STALE_UPDATE`. 4 tests.

Ticket 45: the mocked detail answer includes `guestAccess`.

Ticket 37 (U-B6): the review queue, approve and reject answers; bad bodies `400`, wrong media type `415`, `409` and `404`; the detail JSON includes `reviews`.

Ticket 40: the detail JSON adds `"deliveryPerson":null,"assignments":[]`; the helper passes no assignee and no assignments.

Ticket 41 (U-B6): the detail JSON history carries `"note": null`; `retryReturnedAndFailedAnswerTheDetail`; `badOutcomeBodiesAreInvalidBeforeTheServiceAndRefusalsAreStaleOrNotFound`.

Ticket 52: the queue stubs and verifications gain the `failedMessages` argument (`false`); no other change.

Ticket 42 U-B5: queue stubs gain `collectionDue`; the detail JSON carries the widened `payment`; the `collection=DUE` queue, record and void answer the detail; bad queries and bodies are `400` before the service without echoing amounts, notes or reasons; `text/plain` is `415`; refusals are `409` and `404` envelopes.
Ticket 38: the staff detail contract string carries `byCustomer` on each history entry.

Ticket 39 (U-B8): the whole-body detail pin carries `revision`, `revisions`, the new line keys and `originalTotal`; the revise command answers the detail with `no-store`, passes the parsed body and the actor, refuses bad bodies and a non-JSON type before the service, and maps stale, missing and invalid outcomes to `409`, `404` and `400` without echoing the note.

Ticket 35 U-B6: the payment JSON has the twelve keys; the Refunds queue and the review answer the detail; review refusals are bounded and the own-Order `403` equals the wrong-role body apart from the request id.

Ticket 36 U-B6: the queue stubs take the refund string (`null` when absent); `theRefundsToSendQueueAndTheRecordRouteAnswerTheDetail` (`refund=APPROVED`, the record route parses the body and answers the detail); `recordRefusalsAreBoundedAndTheOwnOrderRefusalIsTheWrongRoleBody` (bad bodies are `400` before the service with nothing echoed, `415`, a malformed id is `404`, own Order is the wrong-role `403`, stale `409`, bounds `400`); `refund=COMPLETED` and `APPROVED` with another filter are `400`.

Ticket 43 U-B6: the queue item and detail contracts carry `cancellationRequested` (`QueueItem.of` passes `false`) and `cancellationRequest`; the two new routes answer the detail, pass the parsed body and actor, refuse bad bodies (`400`) and media types (`415`) before the service, and answer `409` and `404` without echoing a note.
