# `src/admin/UserRolePage.tsx`

Source: [source](<../../../src/admin/UserRolePage.tsx>).

## Purpose

Reads `userId` through Next's client `useParams` and renders `UserRoleForm` with the UUID as its React key. Navigation creates a fresh form, so late detail/save responses from the prior route cannot overwrite the new User or carry an unsaved selection. The form validates UUIDs and guards the session. Navigation races are tested in `tests/UserRoleForm.test.ts`.

Ticket 13 composes a keyed `UserProfileCards` child inside the keyed form. Cards mount only after the guarded role detail succeeds and appear above Role. Both keys follow the route UUID; the cards independently guard stale UUID responses. Profile/card lifecycle is tested in `tests/UserProfileCards.test.ts`.

Ticket 07 adds [`AccountRecoveryCard`](AccountRecoveryCard.tsx.md) after the profile cards in the same slot, so it appears below Addresses and above Role. The children are no longer keyed themselves: the keyed form already remounts them per UUID.
