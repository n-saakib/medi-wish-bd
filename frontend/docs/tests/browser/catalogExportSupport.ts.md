# `tests/browser/catalogExportSupport.ts`

Source: [`tests/browser/catalogExportSupport.ts`](../../../tests/browser/catalogExportSupport.ts)

Tickets 22 and 22.01 end-to-end helpers; not a spec. They own the expected export contract independently of production code.

- **Contract.** `HEADERS` (the 20 export columns: the 15 import template columns in order, `id`, `version`, `kind`, `name`, `brandName` … `sellingPrice`, `mrp`, so export and import share one schema, then Ticket 22.01's five `derived.*` columns: `effectivePrice`, `discountTargetType`, `discountKind`, `discountValue`, `discountSaving`), `exportFileName` and `exportCopy`, the English dialog copy of implementation plan T3 (the hint is Ticket 22.01's P5 text, “Exports catalog fields and today's derived prices; no customer or order data.”) plus `errors.accessDenied` and `errors.genericError` read from `messages/en.json`.
- **Readers.** `parseCsv` requires the UTF-8 BOM and reads RFC 4180 records ending at CRLF; it throws on quote errors, bare line breaks and ragged records. `parseXlsx` reads the ZIP central directory with `zlib`, the first sheet's name, shared and inline strings, cell types and `<f>` count, without an extra dependency; it does not decode `_xHHHH_`, because fastexcel writes such text literally.
- **Expectations.** `expectedDerived(item)` gives the five derived cells of a staff list or detail entry (`effectivePrice` and `appliedDiscount.targetType`, `kind`, `value`, `saving`; absent → empty; never guarded). `derivedOf(row)` returns columns 16–20. `fileRows(bytes, format)` parses export bytes (`{ header, rows, byId }`).
- **Page.** `exportDialog(page)` locates the Export button, the dialog named “Export products”, the Format group, both radios, **Download export** (either label), **Cancel**, the dialog's `hint` paragraph (`.hint`), the dialog's alert and `preparing` status, and the page-level `downloaded` status. `downloadFrom(page, action)` returns the one download's suggested name and bytes.

Also used by the Tickets 21 + 22 round trip [`catalogExchange.spec.ts`](catalogExchange.spec.ts.md) and by Ticket 22.01's [`catalogExportDerivedSupport.ts`](catalogExportDerivedSupport.ts.md). Unit coverage: [`tests/catalogHelpers.test.ts`](../catalogHelpers.test.ts.md).
