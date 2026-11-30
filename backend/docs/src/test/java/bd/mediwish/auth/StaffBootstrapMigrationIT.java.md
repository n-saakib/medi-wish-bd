# `StaffBootstrapMigrationIT.java`

Source: [`src/test/java/bd/mediwish/auth/StaffBootstrapMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/StaffBootstrapMigrationIT.java)

## Purpose

Changeset `010-staff-bootstrap-and-audit` on a populated database. It applies the first nine changesets directly through Liquibase, inserts a Customer with a role, a session and a refresh generation, then starts the application, which applies the rest. The existing refresh cookie still rotates and returns exactly `accessToken`, `tokenType`, `expiresIn` and `user`. Direct SQL then proves the `staff_bootstrap` singleton (a row with `id = 2` and a second row with `id = 1` are rejected), that `security_audit_events` accepts events and rejects an unknown subject, and that deleting the User sets the bootstrap and audit references to `NULL`.

## Verification

1 test, tagged `integration` and `regression`.
