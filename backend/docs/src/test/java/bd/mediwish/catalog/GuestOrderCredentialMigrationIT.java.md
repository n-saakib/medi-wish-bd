# `GuestOrderCredentialMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderCredentialMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderCredentialMigrationIT.java)

Ticket 30 IT-4 for changeset `027-guest-order-credential-version`: the full changelog adds `guest_credential_version INTEGER NOT NULL DEFAULT 1` with `ck_orders_guest_credential_version`, existing Orders read `1`, values below 1 are refused, and a rerun is a no-op. 2 tests.
