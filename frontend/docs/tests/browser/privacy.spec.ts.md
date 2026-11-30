# `tests/browser/privacy.spec.ts`

Source: [`../../../tests/browser/privacy.spec.ts`](../../../tests/browser/privacy.spec.ts)

## Purpose

These are the Ticket 03.02 T6 redaction check and the staff sign-in redaction check, run on each channel.

## Flow

A synthetic Customer:

1. registers;
2. reloads `/account`;
3. signs out;
4. signs in again by email.

Meanwhile the spec captures every access token the page presents in an `Authorization` header, and every refresh and CSRF value the API sets through `Set-Cookie` (the `XSRF-TOKEN` cookie carries the same value as the CSRF bootstrap body). It fails unless it captured at least one of each. It reads headers rather than response bodies, because Chromium can discard a body before Playwright reads it, for example after a navigation. After each step it snapshots storage.

## Assertions

The password, mobile, email and every captured token must not appear in:

- the test API's ECS log (`test-api.log`), which must contain the API's `HTTP response status=` request events, so the scan cannot pass on an empty file;
- any console message;
- any request URL or frame navigation, which includes history writes;
- local storage, session storage, `history.state` and the location, read after each step, and that no IndexedDB database exists, so none can hold a value.

Failures report only the surface and the number of values found, never a value. The user's own profile on `/account` is the one allowed display.

## Staff sign-in

The second test registers a synthetic User through the page, has ADMIN granted, signs out and signs in with the password alone. The session lands on `/staff` with the `Staff access verified` heading; the page is then reloaded so its document response is checked too. Storage is snapshotted after the sign-in and after the reload.

The spec captures every Bearer access token the page sends to the API (at least one is required). The password and every captured token must not appear in the API log, console, URLs and history, or storage and history state, and no IndexedDB database may exist. Every `/staff*` document the browser loaded (exactly `/staff`) and a direct request to `/staff` must carry `Cache-Control: no-store`.

## Not inspected

Browser surfaces these tools cannot reach are not claimed:

- the disk cache;
- crash dumps;
- the operating system's or an extension's view of the page;
- the API origin's HttpOnly refresh cookie, which is expected to hold the refresh value.

## Verification

On 2026-09-27 both tests passed on Chrome 154.0.8037.57 and Edge 154.0.4258.37 as part of `npm run test:browser`. On 2026-11-30 the second test was rewritten for password-only staff sign-in (staff MFA removed for the first release); it has not been run since, because the backend was mid-change.
