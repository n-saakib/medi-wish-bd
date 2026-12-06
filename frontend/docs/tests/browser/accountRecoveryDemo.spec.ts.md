# `tests/browser/accountRecoveryDemo.spec.ts`

Source: [`../../../tests/browser/accountRecoveryDemo.spec.ts`](../../../tests/browser/accountRecoveryDemo.spec.ts)

**E2E-07-40** (`@t07`, `@t07-T8`) runs the six demo steps of the Ticket 07 implementation plan §1. Like [`adminProfilesDemo.spec.ts`](adminProfilesDemo.spec.ts.md), it is skipped unless `MEDI_WISH_DEMO_DIR` is set to an absolute folder outside the repository.

The demo uses three browser contexts: the Admin's page, the Customer's second browser (registered `recover_demo.<hex>`, which stays signed in) and a fresh visitor.

1. The card says "No recovery checks yet."
2. A **Video call** / **Couldn't confirm** check shows "Check saved. No code was issued." and no code. The old password still signs in through the API, and the second browser, reloaded, stays on `/account` with its "Your account" heading (the session restored).
3. An **Identity confirmed** check shows the username and the code. After **Done** and a reload only the "Code issued · expires …" chip shows, and the code is nowhere in the page source (a boolean check, never printed).
4. The visitor follows **Forgot?** from `/sign-in` to `/recover-access`. A wrong code shows the code-invalid message; the right code with a new password shows "Your password is changed."
5. The second browser lands on `/sign-in`. The old password answers `401 AUTHENTICATION_FAILED`, and the same code answers `400 RECOVERY_CODE_INVALID`. The stored mobile and email are unchanged (compared as a boolean), and the new password signs in.
6. A Moderator gets `403 ACCESS_DENIED` on the overview `GET` and the check `POST`.

Each project writes `steps.txt` in its own `run-*` folder under `MEDI_WISH_DEMO_DIR/<project>`. Each line holds the time, the revision (`git rev-parse --short HEAD`, marked `+working-changes` when the tree is dirty), the step, `PASS` and a fixed observed-result phrase. It never records a code, password or contact.

The spec takes no screenshots, because the issued view would capture the code. The manual in-app-browser check at T8 follows the same steps.

Written on 2026-12-06 before the feature exists. Ran and passed on Chrome and Edge on 2026-12-06 at `16709fd` (2 passed, 46 s); each project's `steps.txt` has six PASS lines and no code, password or contact. Evidence folder: `.scratch/launch-reconciliation/ticket-drafts/07 - Recover registered account access after losing verified contacts/evidence/demo-2026-12-06`.
