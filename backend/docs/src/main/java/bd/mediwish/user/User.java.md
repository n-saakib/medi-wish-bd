# `User.java`

Source: [`src/main/java/bd/mediwish/user/User.java`](../../../../../../../src/main/java/bd/mediwish/user/User.java)

JPA entity for a registered User in `users`: ID, immutable normalized username, mobile, optional email, Argon2 password verifier, creation time, optional full name and date of birth, profile version (default 0), account state (default `ACTIVE`), roles version and one eagerly loaded role in `user_roles`.

The constructor owns the UUID and creation `Instant` and assigns `CUSTOMER`. `updateProfile(fullName, mobile, email, dateOfBirth)` replaces the editable fields; `bumpProfileVersion` marks a real profile save. `replacePasswordHash` stores a new encoded password; only Ticket 07 recovery completion calls it, and it leaves profile version, contacts, role and account state unchanged. Username remains immutable. Constraints belong to Liquibase.

`role()` returns the one assignment and throws `IllegalStateException` when there are zero or several (spec S6), never guessing; `roles()` is the read-only singleton projection for staff and profile callers. `replaceRole` replaces it and leaves a repeated assignment unchanged. `rolesVersion()` is the persisted command version; only an actual administrative assignment calls `bumpRolesVersion`. Provisioning and migration keep version zero. The private element collection uses `@BatchSize(50)` so an Admin search page hydrates roles in bounded batches; the database primary key and deferred required-role triggers enforce exactly one committed assignment. `createdAt` supports the bounded Admin projection.

`UserProfile.from` is the smaller session projection; `ProfileView` is the owner-only editing projection. Services own authorization, throttling and session revocation. `UserTest` covers registration, replacement, repeat assignment, version increment and demotion; `StaffRoleMappingIT` pins the delete/insert SQL.

Ticket 46: the nullable `closureRequestedAt` (column `closure_requested_at`) records when closure was requested. `requestClosure(Instant)` is the one writer of `accountState` and the time: it throws `AccountClosingException` unless the state is `ACTIVE`, then sets `CLOSURE_REQUESTED` and the time together (the database CHECK `ck_users_closure_requested` refuses a time on an `ACTIVE` row). `closureRequestedAt()` is null while active and for a closing account that was set outside the request. `UserTest` covers the transition and the refusal.
