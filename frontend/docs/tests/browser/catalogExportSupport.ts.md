# `tests/browser/catalogExportSupport.ts`

Source: [`tests/browser/catalogExportSupport.ts`](../../../tests/browser/catalogExportSupport.ts)

Ticket 22 end-to-end helpers; not a spec. They own the expected export contract independently of production code.

- **Contract.** `HEADERS` (the 15 import template columns in order, `id`, `version`, `kind`, `name`, `brandName` … `sellingPrice`, `mrp`: export and import share one schema), `TEXT_HEADERS` (the eight CSV-guarded columns, `name` … `description`), `exportFileName` and `exportCopy`, the English dialog copy of implementation plan T3 plus `errors.accessDenied` and `errors.genericError` read from `messages/en.json`.
- **Requests.** `exportPath(format, query)` (format first; `undefined` for the missing-format case), `exportFile(actor, format, query, extra?)`, `anonymousExport` and `sendWithBearer` (sends a captured Bearer header, because `actor.get` may renew the 10-second test token). None throws on a non-2xx status.
- **Readers.** `parseCsv` requires the UTF-8 BOM and reads RFC 4180 records ending at CRLF; it throws on quote errors, bare line breaks and ragged records. `parseXlsx` reads the ZIP central directory with `zlib`, the first sheet's name, shared and inline strings, cell types and `<f>` count, without an extra dependency; it does not decode `_xHHHH_`, because fastexcel writes such text literally.
- **Expectations.** `expectedRow(product, format)` builds the 15 cells in `HEADERS` order from a staff detail response (`null` → empty, one `'` before a guarded text value in CSV only). `rowsOf` parses a response; `expectExportWorks` is the fail-first positive control (Admin `200` and the header).
- **Fixtures.** `createF3(admin)` makes a fresh category with a priced active Medicine, an unpriced Equipment and an inactive priced Medicine, named in sort order.
- **Page.** `exportDialog(page)` locates the Export button, the dialog named “Export products”, the Format group, both radios, **Download export** (either label), **Cancel**, the dialog's alert and `preparing` status, and the page-level `downloaded` status. `downloadFrom(page, action)` returns the one download's suggested name and bytes.
- **Authorization changes.** `demote(username)` removes ADMIN with SQL so an issued token belongs to a Customer; `revokeSessions(username)` revokes every session with the sign-out reason code. Both use the guarded run-owned schema of `testApi.ts`.

Also used by the Tickets 21 + 22 round trip [`catalogExchange.spec.ts`](catalogExchange.spec.ts.md). Unit coverage: [`tests/catalogExportSupport.test.ts`](../catalogExportSupport.test.ts.md).
