# `UserProfileIT.java`

Source: [`src/test/java/bd/mediwish/auth/UserProfileIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/UserProfileIT.java)

## Purpose

Ticket 11 owner profile over real HTTP and PostgreSQL (`integration`, `security`, `recovery`, `regression`), on the shared context (`AuthApi.Shared`). Restart durability is in `SessionRestartIT`.

- A save normalizes name and email; the read has exactly the seven keys `username`, `fullName`, `mobile`, `email`, `dateOfBirth`, `accountState` and `version`, `/api/user/me` keeps its own keys, and a password-confirmed mobile change keeps the session and moves sign-in.
- Normalized retries are no-ops that keep a second session and need no password; different stale values and writes from a closing account are refused.
- **R1** Name, email and mobile saves leave every other table but sessions, attempts and audit, the username, the address book (whose saved address holds the mobile that changes) and another User (a DeliveryPerson, who still reads and saves their own profile) as they were. A `userId` or `username` query naming that other User changes neither whose profile is read nor saved.
- A direct `ProfileService` read uses at most two prepared statements and a save at most six.

The route inventory is covered by `catalog/RouteAccessIT`. Captured logs omit tracked profile values and credentials.
