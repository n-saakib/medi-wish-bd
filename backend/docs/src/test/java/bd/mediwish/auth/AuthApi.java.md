# `AuthApi.java`

Source: [`src/test/java/bd/mediwish/auth/AuthApi.java`](../../../../../../../src/test/java/bd/mediwish/auth/AuthApi.java)

## Purpose

Package-private client for the auth integration tests. `tableHashes(written)` returns one hash per table of the run's schema except the named ones, to prove that a command wrote nothing else (`TestDatabase.tableHashes`). `AuthApi.Shared` is a JUnit `ParameterResolver` that stores one `AuthApi` (one schema and one application) in the root extension store, so `RegistrationIT`, `SignInIT`, `SessionIT`, `UserProfileIT`, `ContactChangeIT` and `ConcurrentProfileIT` share one context, which JUnit closes at the end of the run. `start(...)` gives the other auth, profile, address and Admin integration tests their own application and schema, optionally with explicit property overrides and test configurations.

It creates unique synthetic Users (digit-only `017` mobiles), registers and signs them in, and checks every 200 session against the contract: exactly the keys `accessToken`, `tokenType`, `expiresIn` and `user` (whose keys are exactly `username`, `mobile`, `email` and `role`, the role being one of the four role names), a Bearer token, `expiresIn` 900 and an HttpOnly `MW_REFRESH` cookie with a 30-day lifetime; an overload takes an explicit remaining lifetime. Registration must answer exactly `User.profile()`; `User.profile(role)` adds the role for session and `/api/user/me` comparisons. `signedInAdmin` and `signedInSuperAdmin` assert their session reports `ADMIN`. It bootstraps the CSRF pair once and sends refresh and logout with the cookie, the CSRF header and the allowed Origin.

Staff helpers: `staffMe`, `grantRole`/`removeRole` (replace the only stored role by SQL, preserving the per-request authorization fixture intent), `signedInAdmin()` (a registered User given `ADMIN` in the database, then signed in by password) and `signedInSuperAdmin()` (the real provisioning transaction, once per owned schema, then a password sign-in). Both return `StaffSession(user, session)`. `adminUsers` sends filters only in POST JSON; `adminUser` and `putRole` identify by UUID. `profileSearch` and `adminProfile` call the Admin profile routes; tests track their actual search strings before sending them.

Every password, token and cookie it sees is tracked; 204 and error responses, and the captured logs (`assertLogsOmitSecrets`), must omit every tracked value. Database helpers read sessions, generations and revocation reasons (`revoked(user, reason)`), resolve a User by immutable username (`userId`), set `accountState`, and install `failCommitsWhere`, a deferred constraint trigger that makes a matching commit fail. `race` releases two requests at once and returns their responses in argument order (C-01, C-04 and C-05 order theirs with their own row-lock gate instead).

## Profile and contact helpers

`profileOf` and `putProfile` call the owner-only profile contract. Static `profileBody(version, fullName, email, mobile, dateOfBirth)` serializes exactly the five profile keys, keeping nulls; its overload adds an explicit, possibly null or wrong, `currentPassword`. The owner-aware `profileEdit(owner, ...)` keeps the stored mobile (`storedMobile`) and email (`storedEmail`) and supplies the owner's password only when the normalized email changes. `putProfileWithPassword` sends a full edit with a chosen password and tracks it. `attemptLimits(user)` reads the `current_password_attempt_limits` row as `AttemptLimit(windowStartedAt, attempts)`; `ageAttemptLimits(duration)` moves every window back instead of sleeping.

## Address helpers

Address/newAddress track synthetic delivery fields; addressBody/addressEdit serialize exact create/update contracts with nullable labels. addresses/postAddress/putAddress/deleteAddress call owner routes through the normal HTTP client. changeRows and changeTimes read committed change counts and microsecond timestamps in the owned schema. These helpers add no public test route and do not change authentication time.

## Account recovery helpers (Ticket 07)

`recoveryOverview` reads the Admin recovery card; `recordRecoveryCheck` sends a raw body or the exact four-key body built by static `recoveryCheck(commandId, method, outcome, password)`; `issueRecoveryCode(admin, customer)` records a `VIDEO_CALL` `VERIFIED` check with the Admin's password and returns the displayed code; both it and its normalized 12-symbol form (the one the server works on) are tracked as secrets. `completeAccountRecovery` posts a raw body or the three-key body to the public, CSRF-exempt completion route with JSON only. `newPassword()` returns a tracked synthetic password inside the 6–30 rule; `rowsText(table)` returns every row of a table as text so tests can scan stored values for secrets.

## Verification

Exercised by every auth integration test.
