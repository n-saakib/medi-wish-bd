# `tests/browser/guestOrdersPages.spec.ts`

Source: [`../../../tests/browser/guestOrdersPages.spec.ts`](../../../tests/browser/guestOrdersPages.spec.ts)

Ticket 44 T5 page specs against the real jar, PostgreSQL and built Next server. **E2E-44-01** guest Orders G1, G2 and G3 and a Customer's Order A share one fresh mobile; G2 is confirmed through the Ticket 34 API; a Moderator follows **Guest orders** from `/staff`, filters by mobile in a formatted form, by Tracking Number, and by both, sees only guest Orders newest first with the notes, and **Clear** returns the unfiltered list; every table is compared with the API page it showed. **E2E-44-03** (browser half) 22 guest Orders page 20 then 2 with **Next** and **Previous**, focus kept on the pager, the pager using the last applied filter, and **Filter** and **Clear** resetting to the first page. **E2E-44-04** a Tracking Number's row link opens the staff detail with the guest Order's lines, totals and delivery, no credential and no profile link, and a reload keeps it.

Tags: `@t44`, `@t44-T5`, `@cross-25-44` (01), `@cross-34-44` (01, 04). Written test-first on 2026-12-08: fail until `/staff` has a **Guest orders** link.

- 2026-12-08 review fixes: see the "Deviations while writing the specs" entry in [ticket-44-e2e.md](../../ticket-44-e2e.md) and the step comments in the spec.
