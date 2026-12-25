# `src/lib/session.ts`

Source: [`src/lib/session.ts`](../../../src/lib/session.ts)

## Purpose

The browser session client. It keeps the short-lived access token in module memory only, and never persists it or sees the HttpOnly refresh cookie. Requests go through the shared [`api.ts`](api.ts.md) boundary, so each one has the 10-second operation timeout and bounded errors.

## Interface

- `createSessionClient({ baseUrl?, fetch? })` creates a client; tests inject `fetch`. The module also exports one default client's `signIn`, `restoreSession`, `authenticatedFetch` and `signOut`, the role list `userRoles` with `isStaffRole(role)`, and the types `UserRole`, `SessionUser`, `SessionResponse`, `RestoredSession` and `SessionClient`.
- `signIn(identifier, password)` posts `{ identifier, password }` with `credentials: 'include'` to `/api/auth/login`, stores the new access token and returns `{ accessToken, user, staff }`. Other response fields are ignored.
- `restoreSession()` fetches a CSRF token and calls refresh once. It returns `{ user, staff }` when the cookie is accepted and `null` for a `204` (no refresh cookie). A `401` (expired or revoked cookie) and every other failure are rethrown as `ApiError`.
- **Staff access.** `staff` comes from the session's `user.role`: `true` for `MODERATOR` and `ADMIN` (`isStaffRole`, matching the API's role hierarchy), `false` for `CUSTOMER` and `DELIVERY_PERSON`. The client sends no extra request for it; pages that need the staff roles or Super Admin flag load them through [`staff.ts`](staff.ts.md).
- `authenticatedFetch(path, init, readResponse)` resolves `path` against the API base URL and rejects any other origin before fetching. Without an in-memory token it refreshes first. It sends the Bearer token and returns what `readResponse` returns. A `401` is refreshed and retried once. A `401` after that single refresh drops the token and rejects with `AUTHENTICATION_REQUIRED` (`401`) without calling the reader. The unread body of either `401` is closed at once, without waiting; a failed or slow close changes nothing.
- `csrfToken()` (Ticket 25) returns a fresh CSRF token from `GET /api/auth/csrf` for the guest checkout calls; the module exports the default client's `csrfToken` too.
- `signOut()` ends the in-memory session at once, then posts the CSRF-protected logout. A non-2xx response or transport failure rejects, but the local session has already ended.
- `projectSessionUser(body)` validates and projects `username` (≤ 50), `mobile` (≤ 30), `email` (≤ 320 or `null`) and `role` (one of `userRoles`). A missing or unknown role makes the body malformed, so the sign-in or restore fails with `INVALID_RESPONSE`. Tokens are limited to 4096 characters.

## Concurrency

- **One refresh at a time.** Concurrent callers share one in-flight refresh.
- **Cookie-mutation lock.** Sign-in, refresh and logout hold one exclusive same-origin Web Lock (`medi-wish:auth-cookie-mutation`) from the CSRF request until the response is fully read, so tabs never apply refresh-cookie rotations out of order. Web Locks exist only in a secure context (HTTPS or loopback). Without them, for example over plain HTTP at a LAN address, the same operations queue on one module-level promise chain, so they are serialized within the tab but not across tabs (Ticket 03.03 D4). A failed operation does not block the queue. Hosted environments always use HTTPS.
- **Stale results.** A session epoch makes results of requests that used a dropped token fail with `AUTHENTICATION_REQUIRED`. A cookie-mutation epoch does the same for sign-ins and refreshes still queued or in flight when sign-out starts, so none can revive a signed-out client. A request that ends the session advances only the session epoch, so a newer sign-in is kept.

The CSRF token comes from `GET /api/auth/csrf` and is echoed as `X-XSRF-TOKEN`; the frontend and API are separate origins, so the page cannot read the API's cookie. No access credential is written to storage, URLs or logs.

## Verification

[`tests/session.test.ts`](../../tests/session.test.ts.md) covers each operation, restore `204`/`401`/other failures, staff access derived from each role on sign-in and restore, missing or unknown roles, refreshing before a request without a token, the single retry and the closed `401` body, the lock and its in-tab fallback, stale-result guards around sign-out, the timeouts and storage privacy, without a live backend.

## Ticket 40

`isDeliveryRole(role)` is true for every role except `CUSTOMER`: DeliveryPerson and higher may open `/delivery` (D21). Only a DeliveryPerson is ever assigned work there. Used by [`sessionRedirect`](../auth/sessionRedirect.ts.md) and [`DeliveryOrderList`](../delivery/DeliveryOrderList.tsx.md).
