# `DeliveryOutcomeTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeTestApiTest.java)

Unit test of `DeliveryOutcomeTestApi` (U-41-F5 backend part): the body shapes and key order, and `expectOutcomeItem` accepting each outcome status with and without `previousAttempt` while refusing a bad attempt shape or `pickupAllowed` true outside Ready.

Ticket 43 (test-first): the item builders carry `cancellationRequested: false`.
