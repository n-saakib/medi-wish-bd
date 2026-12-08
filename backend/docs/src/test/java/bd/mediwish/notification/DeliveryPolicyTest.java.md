# `DeliveryPolicyTest.java`

Source: [`src/test/java/bd/mediwish/notification/DeliveryPolicyTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/DeliveryPolicyTest.java)

Ticket 26 U-N1 to U-N6 for [`DeliveryPolicy`](../../../../../main/java/bd/mediwish/notification/DeliveryPolicy.java.md) with 5 attempts and a 30 s base: accepted is `SENT` without outcome; each final code fails at any attempt; `PROVIDER_UNAVAILABLE` waits 30 s, 2 min, 8 min, 32 min, is capped at 1 h and fails at the last attempt; `PROVIDER_UNKNOWN`/`INTERRUPTED` retry below it and end `UNKNOWN` at it; a table over every code and attempt shows no `PENDING` at or past max attempts and no past due time. 6 tests.
