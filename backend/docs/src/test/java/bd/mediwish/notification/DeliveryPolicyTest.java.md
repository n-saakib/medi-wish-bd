# `DeliveryPolicyTest.java`

Source: [`src/test/java/bd/mediwish/notification/DeliveryPolicyTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/DeliveryPolicyTest.java)

Ticket 26 U-N1 to U-N6 for [`DeliveryPolicy`](../../../../../main/java/bd/mediwish/notification/DeliveryPolicy.java.md) with 5 attempts and a 30 s base: accepted is `SENT` without outcome; each final code fails at any attempt; `PROVIDER_UNAVAILABLE` waits 30 s, 2, 8 and 32 minutes, fails from the fifth attempt and is capped at 1 h; `PROVIDER_UNKNOWN` and `INTERRUPTED` wait the same way and end `UNKNOWN` from the fifth attempt. 4 tests.
