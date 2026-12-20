# `tests/browser/profileApi.spec.ts`

Source: [`../../../tests/browser/profileApi.spec.ts`](../../../tests/browser/profileApi.spec.ts)

## Purpose

The Ticket 11 API acceptance tests, E2E-11-01 to E2E-11-32 and E2E-11-49 to E2E-11-51, for the first-release profile contract. They call the real test API with Playwright's `request` fixture: `GET` and `PUT /api/user/me/profile`, the only profile routes. The edit carries `fullName`, `email`, `mobile`, `dateOfBirth` and `version`, plus `currentPassword` when the email or mobile changes; a mobile change applies at once and signs out the User's other sessions. Each test runs on the `chrome` and `msedge` projects.

Each is tagged `@t11` and `@t11-T4`. E2E-11-50 is tagged `@t11-T2` instead: it uses only the existing registration route with the T2 identifier formats (plan P12). The tests read and set the stored state through the guarded SQL helpers in [`testApi.ts`](testApi.ts.md) and [`profileSupport.ts`](profileSupport.ts.md) (`storedProfile`, `setAccountState`, `grantRole`, `sessionStates` and `tableFingerprints`). `grantRole` makes the given role the User's only role (DECISIONS S6), and the spec's own `storedRoles` reads it back.

The spec's helpers:

- `rawEdit(user, version, fields)` builds the five editable fields (the stored mobile unless `fields` sets one) with no `currentPassword`, for negative tests. `edit(user, version, fields)` keeps the stored email and adds the fixture password when the email or mobile changes, unless `fields` sets `currentPassword`.
- `everyRoute(api, headers)` sends the `GET` and a changing `PUT`, for authorization checks.
- `staffOnOwnSession(role)` registers a User, makes `role` their only role and signs them in with the password in a request context of their own, returning a `ProfileApi.onSession` client that renews through the refresh route; the caller disposes the context.
- `otherDevice(customer)` signs the Customer in again in a separate context, as another device. `readWith(api, token)` reads the profile with that fixed token, so a revoked session cannot quietly renew. `revokedFor(username, reason)` counts the User's sessions revoked for `reason`.
- `expectNoForeignProfile` sends the id- and name-carrying probes of 28 and 49.
- `emailOfLength` builds an accepted email of an exact length, and `postRegistration` sends a registration unchecked. `paddedJson(value, bytes)` serializes a valid body to exactly `bytes` bytes by adding JSON white space after the opening brace, against `bodyLimit` (16 KiB, the backend's `AuthRequestBodyLimitFilter`).

Every error answer goes through `expectError`, which also checks `no-store` and that `requestId` is non-empty and equals `X-Request-ID`. All data is synthetic.

## Tests

| ID | Checks |
| --- | --- |
| 01 | A new User reads the profile at version 0 with exactly the contract keys (`username`, `fullName`, `mobile`, `email`, `dateOfBirth`, `accountState`, `version`) and `no-store`; `/api/user/me` answers exactly `username`, `mobile`, `email` and the `CUSTOMER` role. |
| 02 | Saving normalizes the full name and the email, stores them and bumps the version once; a GET returns the same. |
| 03 | `null` or blank values clear the optional fields. |
| 04 | A changed email signs in, even in another letter case; the old email gets `401 AUTHENTICATION_FAILED`. |
| 05 | Full name: the 100 UTF-16 unit limit is checked after trimming and before collapsing internal ASCII spaces. `A` + 98 spaces + `B` is accepted as `A B`; 99 or 100 internal spaces get `400` without any stored profile change. 100-character text and Bangla text are accepted; 101-character text, control characters and line breaks get `400`. |
| 06 | Email, the P12 subset: 254 characters in total, a 64-character local part, the `atext` specials, a dotted local part and a 63-character label are accepted and lower-cased. 255 characters, a 65-character local part, a 64-character label, a missing or doubled `@`, a space, an empty part, a single-label domain, an IP literal, a quoted local part, a comment, doubled or edge dots, edge hyphens, a trailing dot and non-ASCII get `400`. |
| 07 | Date of birth: `1900-01-01`, today in Dhaka, `2000-02-29` and `null` are accepted. An earlier date, tomorrow in Dhaka, a non-ISO or impossible date, a word and a number get `400`. |
| 08 | The body needs all five keys and a version that is a JSON integer of 0 or more: `-1`, `null`, `1.5`, `"0"`, `true` and `false` get `400`, and so does a number or boolean full name or email, or a number, boolean or `null` mobile (no coercion). Unknown properties (`username`, `mobileVerified`, `emailVerified`, `pendingMobile`, `accountState`, `id`, `profileVersion`) are refused. `currentPassword` is optional: when present it must be a string of at most 128 characters, so `null`, any other type and 129 characters are refused; a 128-character password on a name-only edit is accepted. A valid control save then succeeds. |
| 09 | The username cannot be changed, and a mass-assignment body changes nothing. |
| 10 | Valid JSON padded with white space to one byte over 16 KiB, `text/plain`, broken JSON, arrays and empty bodies are refused on `PUT`, and nothing is stored. The same valid body padded to exactly 16 KiB is then accepted, so the oversized refusal comes from the body limit alone. |
| 11 | An email another User holds, in any letter case, gets `409 DUPLICATE_USER` with the generic message. The User's own email in upper case is a no-op. |
| 12 | A stale version gets `409 STALE_UPDATE` with the exact message and stores nothing; a stale mobile change is refused the same way, before its password is checked. |
| 13 | An identical save at an old version, as after a lost response, is a no-op, also when it matches only after normalization; a different value at the old version gets `409 STALE_UPDATE` (plan §4.1 order: validation, no-op, version). |
| 14 | Two concurrent different saves from one version get `200` and `409 STALE_UPDATE`. An outcome check only; the backend `ConcurrentProfileIT` proves the paths deterministically. |
| 15 | Two concurrent identical saves both get `200`, with one version bump (outcome check). |
| 16 | Two Users racing to the same new email get `200` and `409 DUPLICATE_USER` (outcome check; the `23505` fallback is proven in `ConcurrentProfileIT`). |
| 17 | A mobile change (sent with the saved full name) with the current password applies at once: the profile, `/api/user/me` and the stored row show the new number, it signs in (the login `user` names it), and the old number gets `401 AUTHENTICATION_FAILED`. |
| 18 | A missing key, an empty or blank string, or a wrong current password refuses a mobile or email change with `400 CURRENT_PASSWORD_INVALID` and the exact message, storing nothing; a name-only edit needs no password. |
| 19 | A new mobile keeps the registration format: exactly 11 ASCII digits after trimming. Empty, blank, 10 or 12 digits, `+88…`, a letter, a hyphen or space inside, or full-width digits get `400`. Ticket 65: a 10- or 12-digit number in Bengali digits (U+09E6–U+09EF) is refused the same way, and an 11-digit Bengali-digit number is accepted and stored in Latin digits (`bengaliOf`, `freshMobile` of [`bengaliDigitsSupport.ts`](bengaliDigitsSupport.ts.md)). The User's own number with padding is a no-op without a password; a padded new number is stored trimmed, without `+880` canonicalization. |
| 20 | A mobile another User holds, also padded, gets `409 DUPLICATE_USER` without echoing it. A wrong password is reported first (`400 CURRENT_PASSWORD_INVALID`), so the refusal reveals nothing about the number. |
| 21 | Two Users racing to the same new mobile get `200` and `409 DUPLICATE_USER`; exactly one holds it (outcome check). |
| 22 | A mobile change revokes another device's session (`401` on its token; revoked as `mobile-changed`), and so does an email change (`email-changed`); the current session keeps working. A change of both revokes once, under `email-changed`. |
| 23 | A full name or date of birth change needs no password and revokes no session. |
| 24 | Two concurrent mobile changes from one version get `200` and `409 STALE_UPDATE`; one of the numbers is stored at version 1. |
| 25 | The removed routes run no handler: the mobile-change `POST`/`DELETE`/verify, email verification and confirm, password reset request and confirm, MFA enrollment and verify, a `PATCH` of the profile and a `PUT /api/user/me`. Each answers only a status that shows no handler ran, with its error envelope: `401 AUTHENTICATION_REQUIRED` or `403 ACCESS_DENIED` (the deny-all rule), `404 NOT_FOUND` or `405 METHOD_NOT_ALLOWED`; a `400`, `409`, `415` or `5xx` fails the test. Nothing changes. |
| 26 | A closing account reads `200` with `CLOSURE_REQUESTED`. Every edit then gets `409 ACCOUNT_CLOSING` with the exact message, whether it is current, stale, identical, invalid or a mobile change, and the database is unchanged. The same edit succeeds once the account is `ACTIVE` again. |
| 27 | A missing, malformed or revoked (signed-out) token gets `401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer` on both routes. |
| 28 | Another User's token neither reads nor changes the victim's profile. No victim value appears in any answer, and the victim's row is unchanged. |
| 29 | Five wrong current passwords answer `400 CURRENT_PASSWORD_INVALID`; then a mobile or email change gets `429 TOO_MANY_ATTEMPTS`, even with the right password, and nothing is stored. A name-only edit still saves. Assumes the test API keeps five counted attempts per window. |
| 30 | A DeliveryPerson, an Admin and a Moderator, each holding only that role and signed in with the password, read their profile, save a name and change their mobile. The staff use separate renewable session contexts. |
| 31 | CORS preflights for GET and PUT from the storefront origin answer `200` with the origin and method allowed. Another origin gets `403`. |
| 32 | R1: after an edit, a mobile change, a refused wrong-password change and a clearing edit, every table outside `profileWritableTables` keeps its fingerprint, and the username never changes. |
| 49 | A Moderator and an Admin, each holding only that role and signed in with the password, save their own profile. Their tokens, sent to routes or queries naming a Customer's id or username, never return or change the Customer's profile. |
| 50 | `@t11-T2`. Registration applies the identifier formats: a 20-character username is accepted and signs in. A 21-character username, one with `@`, a digits-only one, a 10- or 12-digit or non-digit mobile (a 12-digit Bengali-digit one too), and an email over 254 characters, with a 65-character local part, doubled dots, a quoted local part, an IP literal or a single-label domain get `400`, and nothing signs in. Ticket 65: an 11-digit Bengali-digit mobile is accepted, stored in Latin digits, and the User signs in by username and by the Latin mobile. |
| 51 | No identifier can take another kind's value: another User's username or email as a mobile (saved or registered), their mobile or email as a username, and their username or mobile as an email (saved or registered) all get `400`, a format refusal rather than a duplicate check. The other User's identifiers still sign in only that User. |

## Running

```bash
npm run test:browser -- --grep @t11-T4
npm run test:browser -- --grep @t11-T2
```

Run only one browser suite at a time on a machine, because the ports are fixed.

On 2026-11-30 this spec was rewritten for the first release (no staged mobile change, mobile or email verification, or staff MFA); IDs 17–25 and 29 now cover the new behaviour. It has not been run since, because the backend was mid-change.

## Not covered here

- Persistence across a backend restart: `UserProfileIT` covers it.
