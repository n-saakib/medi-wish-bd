# `tests/browser/searchDemo.spec.ts`

Source: [`../../../tests/browser/searchDemo.spec.ts`](../../../tests/browser/searchDemo.spec.ts)

Ticket 19 demonstration (UAT). It is skipped unless `MEDI_WISH_DEMO_DIR` is set; screenshots go to `MEDI_WISH_DEMO_DIR/<project>` and are attached, named by step, never by search text.

- **E2E-19-27**: 26 Medicines from ৳40 to ৳640 (one branded, one with two images and an MRP), a 10 % Category Discount, an inactive Product, an unpriced draft and an Equipment Product. Steps: suggestions in API order; a typo still suggests; brand and generic find the branded Product; results with heading and count, Next/Previous, filters, sort and reload; keyboard open and Escape; empty state, failure and Try again; a Customer gets the guest body and short or long queries are rejected; hidden Products are in no list; the URL stays `/search` and no recorded URL holds the search text.

Tags: `@t19`, `@t19-T8`, `@t19-demo`. Run alone with the demo directory set.

Written test-first on 2026-12-01 before the search route, header box and `/search` page existed; it is expected to fail until Ticket 19 is implemented. It has not been run against a browser yet; see the [Ticket 19 E2E report](../../ticket-19-e2e.md).
