# `tests/browser/reportsPages.spec.ts`

Source: [`tests/browser/reportsPages.spec.ts`](../../../tests/browser/reportsPages.spec.ts)

Ticket 50 E2E-50-01 to 06 ([`ticket-50-e2e.md`](../../ticket-50-e2e.md)). Helpers: [`reportsSupport.ts`](reportsSupport.ts.md). Tags: `@t50 @t50-T5`, plus `@regression`, `@security` and `@cross-NN-50` per case.

Placement, collection and refund days; the three presets; invalid custom ranges; Admin and Moderator equality without customer data; a voided and re-recorded collection; a negative net. After `shiftOrderTo` moves an Order, the refund helpers get the moved `placedAt`, and a collected Order's detail is opened with its payment expectation.

Ticket 51 edit (tag `@cross-50-51`): E2E-50-04 now allows **Download CSV** among the page's controls ("range controls, Refresh and Download CSV"); no coverage was removed.
