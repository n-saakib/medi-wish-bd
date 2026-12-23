# `UserTest.java`

Source: [`UserTest.java`](../../../../../../../src/test/java/bd/mediwish/user/UserTest.java)

Tests the User entity without PostgreSQL. Profile and mobile state: active account, version zero, profile edits including email and mobile, and version increment, with the username unchanged. Single role: registration assigns Customer and roles version zero, replacement removes the previous role, a repeat assignment is a no-op, the administrative version increment is explicit. PostgreSQL integrity is verified separately in `StaffRoleMigrationIT` and `ProfileMigrationIT`.

Ticket 46 (U-B1): `requestClosure` sets the account state and the request time only from `ACTIVE`, leaves the profile version alone, throws `AccountClosingException` when already closing (state and time unchanged) and refuses a null time.

Ticket 47 (U-B1): `completeClosure(closedAt, heldStaffRole)` sets the terminal `CLOSED` state and the closing time, keeps `closureRequestedAt`, clears the full name, date of birth, email and mobile, replaces the password hash with the `User.CLOSED_PASSWORD` marker and renames the username to `closed:<32 hex of the id>`; a former staff account (`heldStaffRole = true`) keeps its username but loses every other profile field. It refuses an `ACTIVE` or an already `CLOSED` account (the first closing time stays) and either closure step without a time. `replacePasswordHash` refuses `CLOSED` (the second barrier of D10), and `requestClosure` still refuses `CLOSED` with `AccountClosingException`. That `ACTIVE` and closing accounts still take a new password is proved by [`AccountRecoveryServiceTest`](../auth/AccountRecoveryServiceTest.java.md).
