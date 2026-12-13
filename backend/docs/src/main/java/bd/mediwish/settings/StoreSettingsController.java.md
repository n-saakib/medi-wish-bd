# `StoreSettingsController.java`

Source: [`src/main/java/bd/mediwish/settings/StoreSettingsController.java`](../../../../../../../src/main/java/bd/mediwish/settings/StoreSettingsController.java)

Ticket 32 Admin routes `GET` and `PUT /api/admin/settings/guest-password-email`, authorized for Admin only in [`SecurityConfiguration`](../web/SecurityConfiguration.java.md). Both answer `{"enabled": boolean}`. The PUT takes JSON only (`415`) and exactly `{"enabled": boolean}`; anything else is `400 INVALID_REQUEST`. The actor comes from the principal.

Covered by `StoreSettingsControllerTest`, `StoreSettingsSecurityTest` and `GuestPasswordEmailIT`.

Ticket 38: `GET` and `PUT /api/admin/settings/cancellation-cutoff` (Admin only through `SecurityConfiguration`). The PUT `consumes` JSON and accepts exactly `{"cutoff": "CONFIRMED" | "READY_FOR_DELIVERY" | "OUT_FOR_DELIVERY"}`; an extra or missing key, null, a number, lower case or any other status is `400 INVALID_REQUEST`; a non-JSON body is `415`. Both answer `200` with `{cutoff, changes:[{at, oldCutoff, newCutoff, actor}]}`.
