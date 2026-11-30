# `UserProfileRegressionIT.java`

Source: [`src/test/java/bd/mediwish/auth/UserProfileRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/UserProfileRegressionIT.java)

## Purpose

R1: profile, email and mobile writes leave every other schema table and the immutable username untouched, through the real API in one dedicated guarded PostgreSQL schema.

## Coverage

After registration and sign-in, the fingerprint helper discovers every base table in the run schema through `information_schema`. Only `users`, `user_sessions`, `user_session_refresh_tokens`, `current_password_attempt_limits`, `security_audit_events` and `databasechangelog*` are excluded as accepted profile-write effects. Each included table contributes its row count and an MD5 of all row values sorted deterministically; the map also detects added or removed tables. Diagnostics expose fingerprints rather than row contents.

A name, email and date-of-birth save and a password-confirmed mobile change must each preserve the baseline fingerprints and the username, while positive assertions confirm each write took effect. The seeded `user_roles` row supplies a non-empty regression table; later tables are included automatically.

Tagged `integration` and `regression`. Closing the test releases its application and removes only its run-owned schema.
