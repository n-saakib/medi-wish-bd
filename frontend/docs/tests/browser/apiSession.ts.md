# `tests/browser/apiSession.ts`

Source: [`../../../tests/browser/apiSession.ts`](../../../tests/browser/apiSession.ts)

## Purpose

A test-only API client for the Ticket 08 and later specs; this file is not a spec. It calls the test API directly, as a script or `curl` would, so the specs can check the role routes' HTTP contract and act as a second person while a browser page stays open.

## `ApiSession`

One signed-in User with their own cookie jar (the `MW_REFRESH` cookie) and the latest access token.

- `ApiSession.signIn(user)` signs in through `POST /api/auth/login` (expects `200`) and records the token. Staff sign in with the password alone, so the session has its role's access at once.
- `refresh()` reads `GET /api/auth/csrf` and posts `/api/auth/refresh` with `X-XSRF-TOKEN`, as the browser does. A `200` replaces the token; the response is returned for the caller to check.
- `call(method, path, { data, headers, token })` sends one `GET`, `PUT`, `POST`, `PATCH`, `DELETE` or `OPTIONS` request with `Authorization: Bearer` (Ticket 52 added `PATCH` and `DELETE` to probe refused write methods). It refreshes first when the token is within 4 seconds of the test API's 10-second lifetime, unless `token` is given: a specific token is sent as it is, and `null` sends no `Authorization` header.
- `tokenAgeMs()` and `dispose()`.

## Actors and role-API wrappers

- `ApiActor` is `{ user, session }`.
- `apiCustomer(request, username?)`, `apiStaff(request, role)` and `apiSuperAdmin(request)` register a synthetic User, replace their role (with [`grantRole`](testApi.ts.md) or [`makeSuperAdmin`](testApi.ts.md)) and sign in with the password; the role applies to the new session at once.
- `findUser`, `readUserRoles` and `changeRole` call the three role routes of the Ticket 08 plan §4.2, expect `200` and return the parsed body; `readUserRoles` also expects `Cache-Control: no-store`. The search is `POST /api/admin/users/search` with the filter as the JSON body, so a username never travels in a URL.
- The four roles, lowest first, are `CUSTOMER`, `DELIVERY_PERSON`, `MODERATOR` and `ADMIN`; a User holds exactly one (DECISIONS S6).

## Assertions

- `expectError(response, status, code)` checks the bounded envelope: exactly `code`, `message` and `requestId`; the backend's message for the code (`errorMessages`, including `STALE_UPDATE`, `ROLE_CHANGE_REFUSED` and `TOO_MANY_ATTEMPTS`); `requestId` equal to `X-Request-ID`; and `Cache-Control: no-store`.
- `expectRevoked(session, rejectedRefresh?)` proves revocation, not expiry: the current token is younger than the lifetime minus one second, `/api/user/me` with it answers `401 AUTHENTICATION_REQUIRED`, and a refresh with the session's cookie answers `401`. Callers refresh the target just before the change, so the token is fresh. When a racing refresh already returned 401, the optional response must carry the exact bounded error and clear its cookie; the subsequent cookie-less refresh must return 204. A successful racing refresh still leaves its new cookie to be rejected with 401.
- `expectActive(session)` expects `/api/user/me` to answer `200`.

Credentials and tokens are held in memory only; nothing is logged, and assertion messages name the step, not the value.

## SQL helper for Ticket 08's tables

It reads what Ticket 08 adds, so it lives here rather than in the shared `testApi.ts`; it calls `checkedTarget` first and accepts only a synthetic username.

- `storedRoles(username)` returns the User's `user_roles` rows, sorted: exactly one once Ticket 08's constraint holds.
