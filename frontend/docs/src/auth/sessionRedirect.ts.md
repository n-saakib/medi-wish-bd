# `src/auth/sessionRedirect.ts`

Source: [`src/auth/sessionRedirect.ts`](../../../src/auth/sessionRedirect.ts)

## Purpose

Decides where a page should send the visitor based on the shared session state. The pages are statically generated and the refresh credential is an HttpOnly cookie on the API origin, so the server cannot know whether a visitor is signed in; redirects run in the browser after the [session provider](SessionProvider.tsx.md) finishes its one restore on load.

## Exports

### `SessionGuard`

`'guest'` for pages meant only for signed-out visitors (sign-in and registration), `'account'` for `/account` pages and `'staff'` for `/staff` pages.

### `sessionRedirect(guard, state): string | null`

Pure function returning the target path, or `null` to stay. Every guard stays while the restore is running.

A signed-in session has one home page chosen by its `staff` flag: `true` → `/staff`, otherwise `/account`.

| Session | `guest` | `account` | `staff` |
| --- | --- | --- | --- |
| Signed in, `staff: false` | `/account` | stay | `/account` |
| Signed in, `staff: true` | `/staff` | stay | stay |
| Signed out | stay | see below | `/sign-in` |

A staff member may therefore still open `/account`, while a Customer or Delivery person session cannot reach `/staff`. While a sign-out is pending, the `account` and `staff` guards both stay put, so the busy button remains visible. For a signed-out visitor the `account` guard goes to `/` right after a sign-out (`signedOut`, `signOutError` or, from Ticket 47, `accountClosed` notice, dropped once the visitor leaves home) and otherwise to `/sign-in`.

### `useSessionRedirect(guard)`

Hook that computes the target from `useSession()` and calls `router.replace(target)` in an effect whenever the target changes. `replace` is used so the redirected page does not stay in browser history.

## Use cases

- [`AccountSummary`](../account/AccountSummary.tsx.md), [`AddressBook`](../account/AddressBook.tsx.md) and [`ProfileForm`](../account/ProfileForm.tsx.md) use `account`: a signed-out visitor goes to sign-in, while a visitor who just signed out goes home, where [`SignOutNotice`](SignOutNotice.tsx.md) announces the result. The page does not move while sign-out is pending, so the busy button remains visible.
- [`SignInForm`](SignInForm.tsx.md) and [`RegistrationForm`](RegistrationForm.tsx.md) use `guest`. A successful sign-in, including the one after registration, reaches the session's home page (`/account`, or `/staff` for a staff session) through this guard rather than through an explicit navigation in the form.
- [`StaffHome`](../staff/StaffHome.tsx.md) and the admin and catalog pages use `staff`.

Redirect targets are fixed paths; no identifier, token or other personal data is placed in a URL.

## Verification

[`tests/SessionProvider.test.ts`](../../tests/SessionProvider.test.ts.md) covers each rule of `sessionRedirect`, including every session-by-guard cell and the hold while restoring. The hook's navigation is observed through a mocked router in the sign-in, registration and account tests.

## Ticket 40 delivery guard

`delivery` keeps a profile whose role passes `isDeliveryRole` (DeliveryPerson and higher), sends a Customer to `/account` and a signed-out visitor to `/sign-in`; nothing moves while restoring. The other guards are unchanged: a DeliveryPerson's own area is still `/account`, which links to **My deliveries**. The routing table in [`tests/SessionProvider.test.ts`](../../tests/SessionProvider.test.ts.md) covers every guard for no profile, Customer, DeliveryPerson and Moderator.
