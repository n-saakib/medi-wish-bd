# `tests/browser/dispatchDemo.spec.ts`

Source: [`../../../tests/browser/dispatchDemo.spec.ts`](../../../tests/browser/dispatchDemo.spec.ts)

Ticket 40 T8 demonstration **E2E-40-30** ([`ticket-40-e2e.md`](../../ticket-40-e2e.md)): implementation plan §2 Demo steps 1–11 with synthetic users. Skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository. Browser adaptations: random usernames, the picker checked by inclusion/exclusion, and the `curl.exe` steps as API requests. Writes `steps.txt` under `<MEDI_WISH_DEMO_DIR>/<project>/run-*` with the revision and one fixed-phrase PASS line per step (no Tracking Number, id, password, mobile, address or name).

Tags: `@t40`, `@t40-T8`. Written test-first on 2026-12-09.

Ticket 41 (2026-12-10): steps on the Ready list select **Ready to pick up** first, because `/delivery` now defaults to **To deliver**.
