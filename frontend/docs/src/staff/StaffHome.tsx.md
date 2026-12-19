# `src/staff/StaffHome.tsx`

Source: [source](<../../../src/staff/StaffHome.tsx>).

## Purpose

Client component for `/staff`, the staff landing page. It loads [`fetchStaffAccess`](../lib/staff.ts.md) from `GET /api/staff/me` only in a staff session (`session.staff === true`) before showing role-appropriate links.

## Export

### `StaffHome()`

Uses `useSessionRedirect('staff')`. It shows `Checking your staff access…` until the API answers, then a card with `Staff access verified`, the username, the translated one-role summary and, when applicable, a `Super Admin` text label. One navigation landmark named `Staff pages` follows in the plan §8.2 order: Users and roles and Discounts (Admin only), then Products and Categories (Admin and Moderator). API authorization remains authoritative. A failure shows one focused danger alert with mapped `errors` copy. When the page arrives with nothing focused (after sign-in), the heading takes focus; a control the user already focused keeps it (closing-pass fix I7, 2026-10-08).

## Design deviation

The staff dashboard (`staff-dashboard.html`) and full staff navigation belong to Ticket 48. This page keeps the staff-access summary and adds the Ticket 08, Ticket 14 and Ticket 16 destinations. The Super Admin label is text, not colour alone.

## Verification

[`tests/StaffHome.test.ts`](../../tests/StaffHome.test.ts.md); browser checks E2E-08-29 (Admin-only Users and roles) and E2E-14-04 (the full link order for Admin and Moderator).

## Ticket 16

The Discounts link to /staff/discounts is available only to Admin staff, alongside the established Product/Category navigation.

## Ticket 34

An **Orders** link to [`/staff/orders`](../staffOrders/StaffOrderList.tsx.md) is the first link of `Staff pages` for Admin and Moderator (plan §8). The staff header gets no Orders link.

## Ticket 44

A **Guest orders** link to [`/staff/guest-orders`](../staffOrders/GuestOrderList.tsx.md) follows **Orders** for Admin and Moderator (`staffHome.guestOrders`).

## Ticket 32

A **Store settings** link to [`/admin/settings`](../admin/StoreSettings.tsx.md) follows Discounts for Admin only (`staffHome.storeSettings`).

## Ticket 50

A **Reports** link to [`/staff/reports`](<../app/(staff)/staff/reports/page.tsx.md>) follows **Guest orders** for Admin and Moderator (`staffHome.reports`).

## Ticket 48

A **Dashboard** link to [`/staff/dashboard`](<../app/(staff)/staff/dashboard/page.tsx.md>) is the first link of `Staff pages` for Admin and Moderator (`staffHome.dashboard`), before **Orders**. The navigation uses the `staff-home-links` class (start-aligned flex with an even gap), which fixes the uneven spacing of the link buttons. The staff header still has no navigation (OQ2).
