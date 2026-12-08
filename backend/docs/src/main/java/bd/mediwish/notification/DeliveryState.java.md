# `DeliveryState.java`

Source: [`src/main/java/bd/mediwish/notification/DeliveryState.java`](../../../../../../../src/main/java/bd/mediwish/notification/DeliveryState.java)

`PENDING`, `SENDING`, `SENT`, `FAILED`, `UNKNOWN`, mirroring `ck_notification_deliveries_state`. `SENT`, `FAILED` and `UNKNOWN` are terminal; `SENDING` holds a lease (`claimed_until`).
