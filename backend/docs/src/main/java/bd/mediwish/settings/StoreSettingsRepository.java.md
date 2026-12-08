# `StoreSettingsRepository.java`

Source: [`src/main/java/bd/mediwish/settings/StoreSettingsRepository.java`](../../../../../../../src/main/java/bd/mediwish/settings/StoreSettingsRepository.java)

Ticket 32 native SQL over the single `store_settings` row (`id = 1`): read `guest_password_email_enabled`, read it `FOR UPDATE`, and write the value with `updated_at` and `updated_by` (exactly one row or it throws).
