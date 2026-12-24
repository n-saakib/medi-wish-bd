# `tests/browser/staffRoles.spec.ts`

Source: [`../../../tests/browser/staffRoles.spec.ts`](../../../tests/browser/staffRoles.spec.ts)

## Purpose

Ticket 08's **Users and roles** pages (`/admin/users`, `/admin/users/<id>`) and what a role change does to the target's open browser. Every User holds exactly one role.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-08-30 (also 42, 43, 46), `@smoke` | both | Moderator, Customer, Moderator, Delivery person: history lines, exact `PUT` bodies with rising `rolesVersion`, search term only in the request body; the target is signed out each time and gets only the new access; a Customer opening the Users page is sent to `/account` (180 s limit). |
| E2E-08-31, 32, 13-05 | Chrome | Signed-out visitors go to sign-in and Customers to their account; a Moderator sees only the denial and no link; a fresh Admin reaches the list from the staff home. |
| E2E-08-34, 35 | Chrome | Locked options with their reason for another Admin, the own row and the Super Admin's row; the Super Admin makes a Customer an Admin and back, checked in the database and API. |
| E2E-08-47, 48 | both | 375 px (47) and 1280 px (48): keyboard-only search, open, arrow-key choice and save; labels, text reasons, focus rings and 44 px targets. |

## Data and limits

Admin, Moderator and Super Admin accounts come from [`support.ts`](support.ts.md) and [`apiSession.ts`](apiSession.ts.md). A second person uses `browser.newContext()`.
