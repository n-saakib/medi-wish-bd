# `tests/browser/guestTrackingDemo.spec.ts`

Source: [`../../../tests/browser/guestTrackingDemo.spec.ts`](../../../tests/browser/guestTrackingDemo.spec.ts)

Ticket 30 **E2E-30-30** opt-in demonstration of the plan §1 script: demo steps 1–10 in the browser and API with synthetic values (each Order gets at most 5 lookups; the lockout uses its own Order as the last API step). Skipped unless `MEDI_WISH_DEMO_DIR` is set; it writes `steps.txt` per browser project there with the revision and one PASS line per step in fixed phrases, never a Tracking Number, password, mobile, address or Order id.

Tags: `@t30`, `@t30-T8`. Written test-first on 2026-12-08: fails until the Ticket 30 feature exists. Coverage and steps: [ticket-30-e2e.md](../../ticket-30-e2e.md).
