# `tests/AccountSummary.test.ts`

Source: [`tests/AccountSummary.test.ts`](../../tests/AccountSummary.test.ts)

## Purpose

Mounted jsdom coverage for [`AccountSummary`](../src/account/AccountSummary.tsx.md) and [`SignOutNotice`](../src/auth/SignOutNotice.tsx.md) through [`renderWithSession`](renderWithSession.ts.md), with `next/navigation` mocked (router plus a fixed `/account` pathname). Each case uses a real session client over the [`fakeApi`](fakeApi.ts.md) routes, whose refresh cookie is accepted and whose `/api/user/me` returns the synthetic profile unless the case overrides a route. The sign-out cases mount both components under one provider, as the root layout shares one provider between the account and home pages. [`installFakeLocks`](fakeApi.ts.md) gives the real session client the cross-tab lock of a secure context, which jsdom lacks.

## Verification

- While the profile request is held open, `Checking your session…` is shown without a heading; the loaded card then shows the API's username, mobile and email (not the restored ones), the request carries the Bearer token, the loaded card exposes an Edit profile link to `/account/profile`, and nothing redirects. A profile without email has no email row.
- While the restore is held open, the status is shown without redirecting; a `204` restore then redirects to `/sign-in` without requesting the profile.
- A profile request that is still `401` after one refresh makes two profile and two refresh requests, removes the card, redirects to `/sign-in`, and the sign-in form mounted alongside announces the expired session.
- A `500` profile response shows the generic alert (not the API message) and keeps the heading and sign-out button, without redirecting.
- Sign-out disables the button with `Signing out…` and stays on the page while pending; on success it redirects to `/` (not `/sign-in`) and `You have been signed out.` is shown as a focused status.
- A failed sign-out redirects to `/` and shows `Sign-out could not be completed.` with a `Try again` button as a focused alert; pressing it keeps the alert with a disabled `Signing out…` button while the logout repeats, then announces `You have been signed out.` with focus.

On 2026-09-26 this suite passed as part of `npm run test:unit`.

Ticket 12 additionally verifies the loaded account links to Addresses.

Ticket 33 (U-F4) verifies the loaded account links, in order, to My orders, Edit profile and Addresses, all secondary.

## Ticket 40

U-F4: **My deliveries** (`/delivery`, primary, first) only for `DELIVERY_PERSON`; Customer, Moderator and Admin see the unchanged links.

## Ticket 46

U-F3: the two exact link-list assertions are updated. The default signed-in Customer's list ends with `['/account/closure', 'btn btn-ghost']` (text `Close account`); in the role table the `CUSTOMER` case expects the account links plus that link, while `DELIVERY_PERSON`, `MODERATOR` and `ADMIN` keep their lists, proving the link is hidden for staff.
