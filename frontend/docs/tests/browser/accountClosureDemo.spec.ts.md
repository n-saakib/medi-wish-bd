# `browser/accountClosureDemo.spec.ts`

Source: [`../../../tests/browser/accountClosureDemo.spec.ts`](../../../tests/browser/accountClosureDemo.spec.ts)

**E2E-46-30** (`@t46`, `@t46-T8`), opt-in demonstration; skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository. Requests closure with open work, shows the closing state on each account page, cancels an existing Order and requests a refund on another (the open count follows), shows a second session's three stale tabs refused with `409`, recovers the account and keeps the closure and request time, tracks the guest Order and checks the API log slice. Writes `steps.txt` per browser project with the revision and one PASS line per step in fixed phrases (no password, Tracking Number, id, mobile, address, name or product). Seven PASS steps. Timeout 900 s.

Written test-first on 2026-12-16 ([`ticket-46-e2e.md`](../../ticket-46-e2e.md)).
