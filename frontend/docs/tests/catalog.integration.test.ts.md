# `tests/catalog.integration.test.ts`

Source: [`../../tests/catalog.integration.test.ts`](../../tests/catalog.integration.test.ts)

## Purpose

Checks the frontend's storefront, search, cart quote, catalog import, catalog export and Product image clients against the running backend. The refusals without a session or with the wrong role are in [`refusals.integration.test.ts`](refusals.integration.test.ts.md).

## Cases covered

- `ticket 17`: the storefront client projects the category list (exact `id` and `name` keys), reads an unknown or malformed Product and an unknown category as `null`, and reads the catalog version key. On an empty catalog the key check has no Category to look at; the browser case E2E-20-10 reads real ones.
- `ticket 18`: the discounted Products read is a list of offers, each with a public id and a discount. Nothing here seeds a Discount, so it normally proves only the route and the empty list; real cards are proven by the browser case E2E-18-05.
- `ticket 19`: every price bucket and sort, and page 9 of an unknown category, are a valid empty page.
- `tickets 19 and 23`: a one-letter search and a quote with quantity 0 are `400 INVALID_REQUEST` without the input.
- `ticket 23`: the quote client reads an empty cart and unknown Products as `UNAVAILABLE` lines with nulls.
- `story 15`: an unknown public image is a bounded `no-store` 404 for `GET` and has no body for `HEAD`.
- `ticket 21` (harness): an Admin previews a one-row CSV (nothing is added), applies it (one Product with that price), and the same id and file again answer the same report without a second Product.
- `ticket 22` (harness): an Admin downloads the catalog filtered to one Product as CSV (file name with the Dhaka date, BOM, final CRLF, the 20 columns, one row) and as a workbook. The date may be that of the start or the end of the test.
- `story 15` (harness): a Moderator uploads two images, sets a text (a second text at the old version is `409 STALE_UPDATE`), swaps the order and removes one; the public address of the kept image answers it with `public, max-age=60` and `nosniff`, the removed one is 404.

Harness cases are skipped without `MEDI_WISH_TEST_SCHEMA` and have a 120-second limit; each makes its own Product and looks only at it. The shared steps are in [`integrationSupport.ts`](integrationSupport.ts.md). The CSV reader, the column list, the PNG fixtures and the midnight guard come from `tests/browser/`.

## Verification

Run it with `npm run test:integration` against the test API, as described on the [test API page](browser/testApi.ts.md). All ten executed cases passed there on 2026-12-24.
