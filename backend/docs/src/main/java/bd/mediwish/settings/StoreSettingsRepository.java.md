# `StoreSettingsRepository.java`

Source: [`src/main/java/bd/mediwish/settings/StoreSettingsRepository.java`](../../../../../../../src/main/java/bd/mediwish/settings/StoreSettingsRepository.java)

Ticket 32 native SQL over the single `store_settings` row (`id = 1`): read `guest_password_email_enabled`, read it `FOR UPDATE`, and write the value with `updated_at` and `updated_by` (exactly one row or it throws).

Ticket 38 adds the cutoff SQL: `cutoff()` (plain read), `cutoffForShare()` (`FOR SHARE`, the cancel's policy read), `lockCutoff()` (`FOR UPDATE`, the PUT), `setCutoff`, `insertCutoffChange(id, old, new, actor, occurredAt, requestId)` and `cutoffChanges(limit)` (`LEFT JOIN users` for the username, `ORDER BY occurred_at DESC, id DESC LIMIT`, served by `ix_cancellation_cutoff_changes_occurred`).
