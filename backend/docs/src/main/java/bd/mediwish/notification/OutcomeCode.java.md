# `OutcomeCode.java`

Source: [`src/main/java/bd/mediwish/notification/OutcomeCode.java`](../../../../../../../src/main/java/bd/mediwish/notification/OutcomeCode.java)

Why an attempt did not end `SENT`, mirroring `ck_notification_deliveries_outcome`, each with one `Kind`:

| Kind | Codes | Effect |
| --- | --- | --- |
| `FINAL` | `REJECTED`, `NO_RECIPIENT`, `LOCAL_FAILURE` | `FAILED` at once |
| `RETRYABLE` | `PROVIDER_UNAVAILABLE` | retried; `FAILED` at max attempts |
| `UNKNOWN` | `PROVIDER_UNKNOWN`, `INTERRUPTED` | retried; `UNKNOWN` at max attempts |
