# `DeliveryOutcomeViewIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeViewIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeViewIT.java)

Ticket 41 IT-41-03 (tags `integration`, `contract`; D6, D13, OD8, OD9): D1's Out list holds only the Out Order and the Ready list only the Ready one (Failed, Delivered and Returned leave the lists); after two failures and retries the card shows the latest attempt's time and note; a staff-recorded failure is shown after a retry; D2, Moderator and Admin list none; a promoted or closure-requested assignee lists nothing and gets `404` on delivered and failed with nothing written until restored; the outcome statuses are not list filters.

Ticket 43 (IT-43-10, `@cross-41-43`): every delivery list item carries `cancellationRequested`, `false` for a Ready item and for an Out item without a request, `true` for an Out item with a request; the pickup answer and the Failed and Delivered answers of an Order that has a request carry `false`; the delivery page holds no note, actor, reason or request id key.
