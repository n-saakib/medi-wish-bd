# `tests/browser/cancellationDemo.spec.ts`

Source: [`../../../tests/browser/cancellationDemo.spec.ts`](../../../tests/browser/cancellationDemo.spec.ts)

Ticket 38 T8 demonstration **E2E-38-30**, skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository: customer cancel with the R1 fingerprints, guest cancel, the support line, an Admin change applied to an open Order and audited, a staff cancellation with a reason, a stale page refused, cancel × pickup and a clean API log. Writes `steps.txt` with the revision and fixed-phrase PASS lines.

Tags: `@t38`, `@t38-T8`. Written test-first on 2026-12-13 ([`ticket-38-e2e.md`](../../ticket-38-e2e.md)); it fails at its first positive control until the Ticket 38 implementation lands.
