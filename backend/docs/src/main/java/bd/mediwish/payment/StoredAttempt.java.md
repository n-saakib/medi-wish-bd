# `StoredAttempt.java`

Source: [`src/main/java/bd/mediwish/payment/StoredAttempt.java`](../../../../../../../src/main/java/bd/mediwish/payment/StoredAttempt.java)

Ticket 27. One `payment_attempts` row as the decision reads it: id, attempt key, request fingerprint, amount, state and gateway URL (only set for `OPEN`). The merchant reference and session key are never read back.
