# `browser/accountClosureCompletionDemo.spec.ts`

Source: [`../../../tests/browser/accountClosureCompletionDemo.spec.ts`](../../../tests/browser/accountClosureCompletionDemo.spec.ts)

**E2E-47-30** (`@t47`, `@t47-T8`, `@t47-sweep`), opt-in demonstration; skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository and `MEDI_WISH_TEST_CLOSURE_SWEEP` is set. Closes an account with nothing open (signed out, new sign-in refused), asks a waiting account to close and follows its open count, records a refund and a collection so the sweep completes it, sends the old tab to sign-in (`sessionExpired`), reads the retained Orders in the staff detail, applies a late correction (void and an excess collection) that leaves `closed_at` and the single audit row unchanged, tracks the guest Order and checks the API log slice. Writes `steps.txt` per browser project with the revision and one PASS line per step in fixed phrases (no password, Tracking Number, id, mobile, address, name or product). Nine PASS steps. Timeout 900 s.

Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../../ticket-47-e2e.md)).
