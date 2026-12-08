# `StoreSettingsService.java`

Source: [`src/main/java/bd/mediwish/settings/StoreSettingsService.java`](../../../../../../../src/main/java/bd/mediwish/settings/StoreSettingsService.java)

Ticket 32 store-wide guest-password email option. `guestPasswordEmailEnabled()` reads in a read-only transaction (joining a caller's, as checkout's write transaction does). `setGuestPasswordEmail(actor, enabled)` locks the row and writes the value, the microsecond time and the Admin only when the value changes; the same value writes nothing. Last write wins; there is no version field. Not servlet-only: checkout uses it.
