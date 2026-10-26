# `src/admin/UserProfileCards.tsx`

Source: [source](../../../src/admin/UserProfileCards.tsx).

## Purpose

Independently authorized, read-only Profile and Addresses cards mounted after the existing role detail loads. The verified staff guard uses `loadProfile`; response state is associated with its UUID and effect cleanup refuses late prior-user responses. The Profile card presents optional full name, mobile verification, pending mobile when present, optional email/birth date and account state. Saved addresses retain server order, optional labels and a textual Default chip; an empty book reads No saved addresses.

Only access denial focuses its bounded alert and drops every field. Not-found and generic failure do not move focus; generic failure offers Try again. Loading likewise preserves the role heading's focus. A stale-role Reload unmounts and remounts the cards once, while a failed role save retains them. No profile/address editing, owner-only email-verification state, orders, MFA or sessions are exposed.

Uses existing card, definition-list and wrapping address styles, with Admin-only view in the Profile heading. `tests/UserProfileCards.test.ts` covers fields, nullable/address states, recovery/denial, UUID races and role-form lifecycle/focus.

The active-session gate excludes sign-out in progress: private data disappears immediately while remote logout is pending, and effect cleanup prevents late replies from restoring it.
