# `tests/SessionProvider.test.ts`

Source: [`tests/SessionProvider.test.ts`](../../tests/SessionProvider.test.ts)

## Purpose

Unit coverage for [`SessionProvider`](../src/auth/SessionProvider.tsx.md), its reducer and the pure [`sessionRedirect`](../src/auth/sessionRedirect.ts.md) rules. It runs under jsdom with a probe component mounted through [`renderWithSession`](renderWithSession.ts.md) and an injected session source, or a real session client over the [`fakeApi`](fakeApi.ts.md) routes. [`installFakeLocks`](fakeApi.ts.md) gives the real session client the cross-tab lock of a secure context, which jsdom lacks.

**Ticket 24 (T24 U-F41).** The merge notice is cleared on sign-out, on an expired protected request and on an expired restore, and kept across a sign-in. "Keeps the cart across sign-in" is unchanged: the provider keeps the guest cart; the account cart sync merges and then removes it.

## Verification

- **Restore:** a restored profile is shared; an empty restore stays quietly signed out; a real client whose refresh answers `401` sets `sessionExpired`; an unexpected error or a non-401 `ApiError` sets `restoreError` without exposing its detail.
- **Actions:** sign-in shares the profile and clears an earlier `sessionExpired` notice from a restore `401`; a failed sign-in is rethrown and leaves the user signed out; sign-out records `signedOut`; a failed sign-out still ends the local session and records `signOutError`; a protected request rejected with `401` is rethrown and ends the session with `sessionExpired`, while another failure is rethrown and keeps the profile. With a real client, a profile request held across sign-out, and across sign-out then sign-in, is released with a `200`: it is rejected, but the provider keeps `signedOut` or the newer profile instead of setting `sessionExpired`. A profile request held across a failed sign-in that then gets a `401`, after a refresh that also fails, still ends the session with `sessionExpired`.
- **Reducer guards:** a restore error arriving during a pending sign-in, or after a successful one, does not produce a stale notice.
- **Notice lifetime:** a notice survives arrival on its own page (`signedOut` on `/`, `accountCreated` on `/sign-in`) and is dropped on any other page; after that, `/account` sends a signed-out visitor to sign-in rather than home.
- **Redirect rules:** no redirect while restoring; the account guard sends signed-out visitors to `/sign-in`, stays while signed in or signing out, and goes to `/` after either sign-out result; the guest guard sends signed-in users to `/account`.
- **Staff routing table:** one table checks all nine combinations of the three guards (`guest`, `account`, `staff`) with a signed-out visitor, a Customer and a staff session (`guest` sends staff to `/staff`; `staff` sends a Customer to `/account`), and every guard stays while restoring; a staff page sends a visitor to `/sign-in`, not home, after sign-out.
- **Staff access:** the staff flag is shared from the restore and from sign-in, and sign-out clears it.
- **Search cleared when a session ends:** after a stored search, a confirmed and an unconfirmed sign-out, a protected request still `401` and a restore that finds an expired session each leave `readSearch()` equal to `emptySearch` and no `mediwish.search` entry; sign-in, an empty restore and a non-401 request failure keep the search.

On 2026-09-27 this suite passed as part of `npm run test:unit`.

Ticket 23 (U-F48) adds a cart block: a confirmed and an unconfirmed sign-out clear the cart (memory and `mediwish.cart`) with the search; a protected request still `401` and an expired restore clear the search but keep the cart; sign-in keeps the cart.

## Ticket 40

The `sessionRedirect` routing table adds the `delivery` guard and a DeliveryPerson column: the delivery guard keeps DeliveryPerson and Moderator, sends a Customer to `/account`; a DeliveryPerson's own area stays `/account`.

## Ticket 47 (U-F3)

`signOut({ notice: 'accountClosed' })` records `accountClosed` instead of `signedOut` on success and, because every session is already revoked, instead of `signOutError` when the logout call fails; a later plain sign-out records the ordinary notice again; the cart, search and merge notice are cleared as for any sign-out. The `accountClosed` notice survives a page change to `/` and is dropped on `/sign-in`, `/account`, `/cart` and `/register`. Red until production adds the option and the notice. Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../ticket-47-e2e.md)).
