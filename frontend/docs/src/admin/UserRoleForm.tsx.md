# `src/admin/UserRoleForm.tsx`

Source: [source](<../../../src/admin/UserRoleForm.tsx>).

## Purpose

The guarded UUID detail and single-role replacement component. Invalid UUIDs show not-found without an API call. Each radio is enabled only when included in `assignableRoles`; self, Super Admin and ordinary-Admin restrictions have visible reasons and the Admin radio has an accessible description.

Save is disabled until another permitted role is selected and rejects duplicate submits while busy. Success replaces detail/version/history and focuses its status. Failures clear busy while preserving intent and version for a safe retry; a stale conflict offers Reload and resets selection to the fresh record. Errors reuse the shared errorMessageKey mapping, narrowed to staleUpdate, roleChangeRefused, accessDenied and notFound; all other failures keep generic bounded translated copy. History dates use shared `formatDateTime` in Asia/Dhaka with `d Mon yyyy, h:mm am|pm`; deleted actors read “a deleted account”. An optional `children` slot mounts only after role detail loads, above the Role card. The page uses it for independently loaded read-only Profile/Addresses cards. Reload clears detail and unmounts the slot, then remounts it with the fresh record; failed role saves keep it mounted. Session controls remain outside this form. `tests/UserRoleForm.test.ts` covers permissions, interactions, recovery, guards and history.

Staff UI correction (2026-10-08): the username heading is focusable (`tabIndex={-1}`), and pressing the stale-update **Reload** moves focus to it once the fresh record renders, instead of leaving focus on the page body when the button disappears; a failed reload focuses its own alert. A load refused with `ACCESS_DENIED` already shows only the denial; a save refused with it keeps the loaded form, as before.

Role-history times use the shared [`formatDateTime`](../lib/dateTime.ts.md) (2026-10-08): `27 Sep 2026, 9:02 am` in Asia/Dhaka, matching the product history and the page designs. They previously used the browser's own time zone and a 24-hour clock.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged. The member-since cell uses `formatMonth`.
