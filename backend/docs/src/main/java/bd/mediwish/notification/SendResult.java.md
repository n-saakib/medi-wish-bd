# `SendResult.java`

Source: [`src/main/java/bd/mediwish/notification/SendResult.java`](../../../../../../../src/main/java/bd/mediwish/notification/SendResult.java)

Public sealed interface with four no-arg records: `Accepted` (the provider took it), `Rejected` (definite refusal, final), `Unavailable` (definitely not accepted, retryable) and `Unknown` (may have reached the provider). The worker maps them to `SENT`, `REJECTED`, `PROVIDER_UNAVAILABLE` and `PROVIDER_UNKNOWN`.
