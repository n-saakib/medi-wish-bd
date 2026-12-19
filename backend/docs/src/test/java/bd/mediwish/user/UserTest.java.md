# `UserTest.java`

Source: [`UserTest.java`](../../../../../../../src/test/java/bd/mediwish/user/UserTest.java)

Tests the User entity without PostgreSQL. Profile and mobile state: active account, version zero, profile edits including email and mobile, and version increment, with the username unchanged. Single role: registration assigns Customer and roles version zero, replacement removes the previous role, a repeat assignment is a no-op, the administrative version increment is explicit. PostgreSQL integrity is verified separately in `StaffRoleMigrationIT` and `ProfileMigrationIT`.

Ticket 46 (U-B1): `requestClosure` sets the account state and the request time only from `ACTIVE`, leaves the profile version alone, throws `AccountClosingException` when already closing (state and time unchanged) and refuses a null time.
