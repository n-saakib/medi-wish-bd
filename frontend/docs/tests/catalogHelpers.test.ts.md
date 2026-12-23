# `catalogHelpers.test.ts`

Source: [`../../tests/catalogHelpers.test.ts`](../../tests/catalogHelpers.test.ts)

Unit checks of the catalog browser helpers: a lenient reader, oracle or recorder, or a fixture that is wrong for another reason than its own, would let a defect pass the specs. No running application, browser or PostgreSQL. One top-level `describe` per helper:

- [`catalogCacheSupport.ts`](browser/catalogCacheSupport.ts.md): private cache headers, path classes, the `cv` key and `summarize`; `expectNoCatalogLeak` and `expectSiteLog` refuse one wrong value per check; `startCatalogAdapter`, against a local stub upstream, forwards a GET with only `Accept`, records header presence only and fails each version mode in its own way.
- [`catalogExportSupport.ts`](browser/catalogExportSupport.ts.md): the CSV reader (BOM, quoting, CRLF inside a cell, Bengali text; refusals) and the XLSX reader (P-1 to P-3).
- [`catalogImportFixtures.ts`](browser/catalogImportFixtures.ts.md): every workbook and CSV option changes the file, and each hazard workbook is a readable archive with only its own hazard.
- [`discountSupport.ts`](browser/discountSupport.ts.md): Dhaka dates and the midnight wait; the Discount, applied-discount, public price and history guards refuse corrupt values; page defaults and tab counts; bounded success and error envelopes.
- [`homeOffersSupport.ts`](browser/homeOffersSupport.ts.md): exact share comparison and the offers order.
- [`imageFixtures.ts`](browser/imageFixtures.ts.md): each invalid upload is wrong only for its stated reason (pixels, size and dimension limits, JPEG framing, declared MIME), and metadata fixtures stay valid images that carry the marker.
- [`searchSupport.ts`](browser/searchSupport.ts.md): `typo` changes exactly one letter.
- [`storefrontSupport.ts`](browser/storefrontSupport.ts.md): copy matching; names whose lower-case order differs from byte order and malformed ids; price, card, page, details, header and not-found guards; API log lines are matched only once complete, by request id and status.

Run with `npx vitest run --project unit tests/catalogHelpers.test.ts`. Ticket evidence: [`ticket-22-e2e.md`](../ticket-22-e2e.md), [`ticket-49-e2e.md`](../ticket-49-e2e.md).
