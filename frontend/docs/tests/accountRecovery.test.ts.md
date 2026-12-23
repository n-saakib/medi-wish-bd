# `tests/accountRecovery.test.ts`

Source: [source](../../tests/accountRecovery.test.ts).

## Purpose

Units for [`src/lib/accountRecovery.ts`](../src/lib/accountRecovery.ts.md): code normalization (separators, case, look-alikes, wrong length and alphabet), overview and check projections (unknown values rejected, extra keys dropped, at most 20 rows, a code only on a fresh verified check with its expiry, and a fresh verified check without one rejected), the admin GET/POST paths and bodies, malformed ids sending nothing, a bounded `403 ACCESS_DENIED` error, and completion (`204` succeeds, error codes surface, `200` is rejected).
