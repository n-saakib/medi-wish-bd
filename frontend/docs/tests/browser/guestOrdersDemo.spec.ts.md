# `tests/browser/guestOrdersDemo.spec.ts`

Source: [`../../../tests/browser/guestOrdersDemo.spec.ts`](../../../tests/browser/guestOrdersDemo.spec.ts)

Ticket 44 T8 demonstration **E2E-44-30**, opt-in: skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository. Follows [`staffOrdersDemo.spec.ts`](staffOrdersDemo.spec.ts.md): two guest Orders and an account Order under one fresh mobile, the Moderator opens **Guest orders**, filters by the formatted mobile, by Tracking Number and by both, sees an account Tracking Number find nothing, an invalid mobile refused inline and **Clear**, opens a detail, and the Customer and an anonymous caller are refused. Writes `steps.txt` per browser project with the revision and one PASS line per step in fixed phrases: never a Tracking Number, Order id, password, mobile or address.

Tags: `@t44`, `@t44-T8`. Written test-first on 2026-12-08: cannot pass before the feature exists.

- 2026-12-08 review fixes: see the "Deviations while writing the specs" entry in [ticket-44-e2e.md](../../ticket-44-e2e.md) and the step comments in the spec.
