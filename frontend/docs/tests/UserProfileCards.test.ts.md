# `tests/UserProfileCards.test.ts`

Source: [source](../../tests/UserProfileCards.test.ts).

## Purpose

Mounted read-only profile/address behavior through real session/translation providers and an exact-path HTTP adapter. Covers every displayed field, mobile verification and optional pending mobile, Not provided states, closing accounts, zero/one/three ordered addresses and default labels. Denial shows only its focused bounded alert, including after generic-error retry; not-found/generic/loading states preserve focus.

A mutable-ID harness without React keys proves prior-user late responses cannot overwrite the next profile. Integrated role-page cases check card placement, one fresh profile request after stale-role Reload, retained heading focus, unchanged cards after failed role save and no profile request when the role detail itself is denied.

Held real-client logout cases cover both loaded and pending data: sign-out must hide private fields immediately, and a late response cannot restore them while logout is pending.
