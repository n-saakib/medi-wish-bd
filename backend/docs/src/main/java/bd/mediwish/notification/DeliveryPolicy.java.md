# `DeliveryPolicy.java`

Source: [`src/main/java/bd/mediwish/notification/DeliveryPolicy.java`](../../../../../../../src/main/java/bd/mediwish/notification/DeliveryPolicy.java)

The one retry rule (E9). `sent()` gives `SENT` with no outcome. `after(outcome, attempt, now)`: a final outcome gives `FAILED`; below `max-attempts` a retryable or unknown outcome gives `PENDING` at `now + backoff(attempt)`; at `max-attempts` it gives `UNKNOWN` for an unknown outcome, else `FAILED`. `backoff(n) = min(retry-base x 4^(n-1), 1 h)`, no jitter; with the defaults 30 s, 2 min, 8 min, 32 min. `BACKOFF_FACTOR` and `MAX_BACKOFF` are public so tests compute due times. Unit test: [`DeliveryPolicyTest`](../../../../../test/java/bd/mediwish/notification/DeliveryPolicyTest.java.md).
