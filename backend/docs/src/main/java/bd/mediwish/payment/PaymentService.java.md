# `PaymentService.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentService.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentService.java)

Ticket 27. The D10 orchestration; no pooled connection is held across the gateway call.

1. One `READ_COMMITTED` transaction locks the Order in the caller's scope (`404` when absent), reads the attempt with this key and the live attempt, and applies `PaymentRules.decide`. A replay returns the stored attempt; a refusal throws its exception; a new attempt is inserted `INITIATING` with a fresh merchant reference (up to 5 tries on a taken reference) and committed.
2. One gateway call outside any transaction.
3. A short `READ_COMMITTED` transaction records the outcome (`OPEN` with URL and session key, `UNKNOWN`, or `NOT_OPENED`), fenced on `INITIATING`.

If step 3 fails (exception or 0 rows) the attempt stays `INITIATING`, so it is answered `VERIFYING` from then on, and the request fails with `500 INTERNAL_ERROR`. `Refused` answers `503 PAYMENT_UNAVAILABLE` after recording `NOT_OPENED`. Exactly one `INFO` line per initiation that reaches the service (impl 6.3), `payment.start outcome=<class> durationMs=<n>`, with the request id from the MDC. Classes: `OPENED`, `REFUSED`, `UNKNOWN`, `RECORD_FAILED` after a gateway call; `REPLAYED`; `NOT_FOUND`, `CONFLICT`, `IN_PROGRESS`, `CHANGED`, `UNAVAILABLE` for refusals before a call; `ERROR` for anything else. Requests the controller rejects first (malformed body, missing binding) log nothing here. Times are truncated to microseconds.
