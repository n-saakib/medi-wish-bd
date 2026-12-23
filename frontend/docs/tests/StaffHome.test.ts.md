# `tests/StaffHome.test.ts`

Source: [source](<../../tests/StaffHome.test.ts>).

## Purpose

Units through real session/translation providers and a real session client whose restore returns an `ADMIN` session, then `GET /api/staff/me` for loading staff access (`Staff access verified` heading), one-role summaries, Super Admin labels, Admin-only Users and roles navigation, a Delivery person session sent to `/account` without any `GET /api/staff/me` request, focused errors, Bearer authentication and sign-out. The staff projection rejects multiple/unknown roles, malformed fields and Super Admin without ADMIN while discarding extra profile fields.

The `Staff pages` navigation is compared as one ordered list of link text and address. Admin: Dashboard, Orders, Guest orders, Reports, Users and roles, Discounts, Store settings, Products, Categories. Moderator: the same without Users and roles, Discounts and Store settings. The staff header has no Orders or Dashboard link.

Closing-pass regression (2026-10-08): when access loads with nothing focused, the heading takes focus; a focused Sign out button keeps it. It failed before the fix.

## Ticket 65

The sign-out button is selected as `header button[aria-label="Sign out"]`, because the header now also holds the language switch button (a plain `header button` would match the switch first).
