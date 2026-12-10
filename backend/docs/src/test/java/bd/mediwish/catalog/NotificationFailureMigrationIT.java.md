# `NotificationFailureMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureMigrationIT.java)

Ticket 52 IT-52-08 (tags `integration`, `migration`; AC6; C16) for changeset `052-notification-follow-up`, appended after `040-dispatch`. 4 tests:

- an empty install adds the nullable `followed_up_at` and `followed_up_by` (a `users` reference, `ON DELETE SET NULL`) and the check `ck_notification_deliveries_follow_up`, with no new index; a rerun is a no-op;
- the check refuses a who without a when; a when alone and both together are allowed;
- an upgrade from `040-dispatch` keeps every delivery row with both new columns null;
- deleting the user who followed up keeps the time, shows `by` as null and keeps the Order delisted.
