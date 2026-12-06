# `src/app/(auth)/recover-access/page.tsx`

Source: [`src/app/(auth)/recover-access/page.tsx`](../../../../../src/app/(auth)/recover-access/page.tsx)

## Purpose

The public `/recover-access` route (Ticket 07), reached from the sign-in page's **Forgot?** link. It sets the translated `recoverAccess.title` (`Recover your account · Medi Wish`) and renders [`AccountRecoveryForm`](../../../auth/AccountRecoveryForm.tsx.md) inside the auth layout.

## Boundaries

The route is static and carries no session data; the code and passwords are only ever sent in the POST body.

## Verification

Form behavior is covered by [`tests/AccountRecoveryForm.test.tsx`](../../../../tests/AccountRecoveryForm.test.tsx.md); the route by the Ticket 07 browser suites.
