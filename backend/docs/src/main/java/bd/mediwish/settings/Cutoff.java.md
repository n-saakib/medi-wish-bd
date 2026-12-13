# `Cutoff.java`

Source: [`src/main/java/bd/mediwish/settings/Cutoff.java`](../../../../../../../src/main/java/bd/mediwish/settings/Cutoff.java)

Ticket 38 (implementation plan D1): the public enum of the stored cancellation cutoff, the Order status whose **entry** closes self-service cancellation: `CONFIRMED`, `READY_FOR_DELIVERY` (the default) or `OUT_FOR_DELIVERY`. No "never" value exists, so staff support is always needed once an Order is out for delivery. It lives in `settings`, which never imports `order`, so the dependency stays one way (`order` reads it through `StoreSettingsService`). The database check `ck_store_settings_cancellation_cutoff` holds the same three names.
