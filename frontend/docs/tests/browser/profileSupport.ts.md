# `tests/browser/profileSupport.ts`

Source: [`../../../tests/browser/profileSupport.ts`](../../../tests/browser/profileSupport.ts)

## Purpose

Shared helpers for the Ticket 11 specs, [`profileApi.spec.ts`](profileApi.spec.ts.md) and [`profile.spec.ts`](profile.spec.ts.md). It is not a spec. Its data is synthetic, and it never prints a profile value.

## Exports

- **`copy`** — the profile contract strings. The API and the page must match them exactly:
  - `staleApi` and `staleUpdate`: `This record changed after you opened it. Reload and try again.`
  - `closingApi`: `This account is closing, so it can't be changed.`
  - `accountClosing`: `Your account is closing.`
  - `duplicateUser`: the shared `errors.duplicateUser` text.
  - `checkDetails`: `Check your details and try again.`
  - `profileSaved`: `Profile saved.`
  - the three field errors: `fullNameInvalid`, `emailInvalid` and `dateOfBirthInvalid`.
  - `currentPasswordRequired`: the page's error under `Current password`, `Enter your current password to change your email or mobile.`
  - `currentPasswordApi`: the API's `CURRENT_PASSWORD_INVALID` message, `Enter your current password to change your email or mobile number.`
  - `tooManyAttempts`: `Too many attempts. Try again later.`
- **`profilePath`** (`/api/user/me/profile`), the only profile route; a mobile change is part of the profile `PUT`.
- **`Profile`** and **`profileKeys`** — the response body (`username`, `fullName`, `mobile`, `email`, `dateOfBirth`, `accountState`, `version`) and its exact sorted key list.
- **`profileWritableTables`** — the only tables a profile edit may write: `users`, the two session tables (other sessions are revoked on an email or mobile change), `current_password_attempt_limits`, `security_audit_events` and the Liquibase tables.
- **`syntheticMobile()`** returns `018` and 8 random digits (11 digits, plan P12). **`syntheticDigits(length)`** returns `01` and random digits up to `length`, for mobile format checks. **`syntheticFullName()`** returns a name that is easy to find in a scan.
- **`dhakaDate(days, from)`** gives the `yyyy-MM-dd` date in Asia/Dhaka. **`awayFromDhakaMidnight(page?)`** waits past Dhaka midnight when it is under 20 seconds away, so a "today" and "tomorrow" pair stays valid.
- **`registerByApi(api, customer?)`** registers a User through the API. **`signInByApi(api, identifier, password)`** signs one in.
- **`ProfileApi`** — the profile route for one User over a Playwright `APIRequestContext`:
  - Clients are made by `register`, `forUser` (an existing password User) and `onSession(api, customer, { accessToken })` (an existing session, such as a staff session signed in elsewhere; `api` must be that User's own request context, because it holds the session's refresh cookie).
  - The Bearer token is renewed once half of the 10-second test access token is spent. A password User signs in again. A session client calls `GET /api/auth/csrf` and then `POST /api/auth/refresh` with `X-XSRF-TOKEN`, keeping the same session, and checks that the answer names the same User. Concurrent calls share one renewal, because a replayed refresh cookie revokes the session.
  - `get` and `put(body, contentType)` send an object as JSON and a string as the raw body.
  - `profile()` reads the profile and checks it. `save(edit)` puts the current values (including the mobile) with the edit at the current version, and sends the fixture password as `currentPassword` when the edit changes the email or mobile, unless the edit sets `currentPassword` itself.
- **`contactChanged(body, saved)`** tells whether an edit body changes the saved email or mobile as the API compares them (trimmed; email lower-cased, empty read as none).
- **`expectNoStore(response)`** checks for the `no-store` directive.
- **`expectProfile(response, 200)`** checks the status, `no-store` and the exact profile keys.
- **`expectError(response, status, code, message?)`** checks the bounded envelope: exactly `code`, `message` and `requestId`, with `no-store`, and a non-empty `requestId` equal to the `X-Request-ID` header.
- **`openProfile(page, customer)`** signs in through the form, waits for `/account`, then opens `/account/profile` and waits for the `Profile` heading and the `Full name` field.
- **`recordProfileCalls(page)`** collects each real call a page makes to the profile route: `method`, `path`, `status` and the request `body`. It skips CORS preflights, and it skips the `401` that the session client refreshes and retries once.
- **`recordProfileRequests(page)`** collects every request (`METHOD path`) the page sends to the profile route, whatever the answer, including a `401` or no answer; CORS preflights are skipped.
- **`urlScanText(url)`** returns a URL with its decoded forms (the whole URL, path, query names and values, fragment; `+` read as a space) for privacy scans. **`encodedForms(value)`** returns a value as typed, percent-encoded and form-encoded (`+` for a space).

## Layout and keyboard checks

Moved here from the removed recovery helpers, for the profile page's layout tests.

- **`expectLayout(page, scope)`** expects no horizontal page scroll, a label on every input in `scope`, targets of at least 44 px, and, when `scope` is a dialog, content that fits inside the viewport without sideways scrolling.
- **`accentColour(page)`** returns the computed amber `--accent` colour.
- **`expectKeyboardOrder(page)`** presses Tab from a fresh page and expects every visible, enabled control in page order (a link with `tabindex="-1"`, such as a product card's image link, is not a Tab stop) (a date input's segments count once), each with the amber focus ring.

## Database state helpers

These read or change the profile columns, so they live here rather than in `testApi.ts`; they use `psql` and `checkedTarget` from there, with the same schema and synthetic-username guards. Each throws when no User matches.

- **`setAccountState(username, 'ACTIVE' | 'CLOSURE_REQUESTED')`** sets `users.account_state`. The closure tickets (46/47) will own this change; Ticket 11 has no route for it.
- **`storedProfile(username)`** returns the User's id, username, profile columns, mobile, `profile_version` and `account_state`, read straight from the database.

Raw `put` sends the body unmodified, for negative tests.
