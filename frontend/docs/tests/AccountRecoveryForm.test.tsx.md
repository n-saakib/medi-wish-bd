# `tests/AccountRecoveryForm.test.tsx`

Source: [source](../../tests/AccountRecoveryForm.test.tsx).

## Purpose

Mounted units for [`AccountRecoveryForm`](../src/auth/AccountRecoveryForm.tsx.md). The completion's global `fetch` is stubbed with the exact-path adapter. Covers the copy, labels and native POST form and every missing field named with focus on the first; one malformed code (the code format itself is in [`accountRecovery.test.ts`](accountRecovery.test.ts.md)) and bad passwords refused without a request; a new password over 30 characters cleared with the `passwordTooLong` alert, no `maxlength` attribute, and the error gone on retyping; the trimmed username and normalized code sent, with the busy state; `RECOVERY_CODE_INVALID` under the code as an alert (code and password cleared, code focused; client-check errors are not alerts); a network alert that keeps username and code; success leaving only the Sign in link and no typed value; and a signed-in visitor sent to `/account`.
