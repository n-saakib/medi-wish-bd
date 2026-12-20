# `tests/StaffHome.test.ts`

Source: [source](<../../tests/StaffHome.test.ts>).

## Purpose

Units through real session/translation providers and a real session client whose restore returns an `ADMIN` session, then `GET /api/staff/me` for loading staff access (`Staff access verified` heading), one-role summaries, Super Admin labels, Admin-only Users and roles navigation, Customer and Delivery person sessions sent to `/account` without any `GET /api/staff/me` request, focused errors, Bearer authentication and sign-out. The staff projection rejects multiple/unknown roles, malformed fields and Super Admin without ADMIN while discarding extra profile fields.

The link group is asserted as a navigation landmark named `Staff pages`.

Closing-pass regression (2026-10-08): when access loads with nothing focused, the heading takes focus; a focused Sign out button keeps it. It failed before the fix.

## Ticket 16

Ticket 16 asserts the Discounts link is present for Admin and absent for Moderator. Admin and Moderator both get the Products and Categories links.

## Ticket 34

U-F5: for Admin and Moderator, the first `Staff pages` link is **Orders** to `/staff/orders`; Users and roles is present only for Admin; the staff header has no Orders link.

## Ticket 44

The second `Staff pages` link is **Guest orders** to `/staff/guest-orders` for Admin and Moderator.

## Ticket 32

**Store settings** to `/admin/settings` is present for Admin and absent for Moderator.

## Ticket 50

U-50-F3: **Reports** to `/staff/reports` follows **Guest orders** for Admin and Moderator. Red until the link exists.

## Ticket 48

U-F5 and U-50-F3 updated test-first (2026-12-19): for Admin and Moderator the first `Staff pages` link is **Dashboard** to `/staff/dashboard`, then **Orders**, **Guest orders** and **Reports** (index 3); Users and roles stays Admin-only.

## Ticket 65

The sign-out button is selected as `header button[aria-label="Sign out"]`, because the header now also holds the language switch button (a plain `header button` would match the switch first).
