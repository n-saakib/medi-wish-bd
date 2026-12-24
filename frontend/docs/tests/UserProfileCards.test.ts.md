# `tests/UserProfileCards.test.ts`

Source: [source](../../tests/UserProfileCards.test.ts).

## Purpose

Mounted read-only profile/address behavior through real session/translation providers and an exact-path HTTP adapter. Covers every displayed field (with no pending-mobile or verification text), Not provided states, closing accounts, zero/one/three ordered addresses and default labels. A denial answered to **Try again** shows only its focused bounded alert; not-found/generic/loading states preserve focus.

A mutable-ID harness without React keys proves prior-user late responses cannot overwrite the next profile. Integrated role-page cases check card placement, one fresh profile request after stale-role Reload, retained heading focus, unchanged cards after failed role save, and no profile or account-recovery request while the role detail is still loading (a denied detail mounting no child is in [UserRoleForm](UserRoleForm.test.ts.md)).

Held real-client logout cases cover both loaded and pending data: sign-out must hide private fields immediately, and a late response cannot restore them while logout is pending.

Ticket 07: the adapter answers `/account-recovery` with an eligible empty overview; the integrated heading order is Profile, Addresses, Account recovery, Role, Change history, with one recovery request.
