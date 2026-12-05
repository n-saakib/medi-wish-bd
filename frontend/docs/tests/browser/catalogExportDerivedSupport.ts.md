# `tests/browser/catalogExportDerivedSupport.ts`

Source: [`tests/browser/catalogExportDerivedSupport.ts`](../../../tests/browser/catalogExportDerivedSupport.ts)

Ticket 22.01 end-to-end helpers (browser test plan §3.3). Not a spec.

| Export | Purpose |
| --- | --- |
| `createF4`, `F4`, `f4Keys`, `f4Expected` | Fixture F4 made through the real API by an Admin: categories `Derived P/Q <mark>`, Products A–G and the Discounts DA (Product A, 10 %), DP (Category P, flat 5.00) and DE (Product E, 13 %), all starting today with no end. `f4Expected` holds the hard-coded derived cells (A `90.00/PRODUCT/PERCENTAGE/10/10.00`, B `45.00/CATEGORY/FLAT/5.00/5.00`, C empty, D `80.00`, E `10.87/…/1.63`, inactive F `25.00/CATEGORY/FLAT/5.00/5.00`, G `4.00`). Refuses to run near Asia/Dhaka midnight. |
| `expect20` | The positive control: the file header equals the 20-name `HEADERS`. |
| `exportedFile` | One export that must answer `200` with the 20-column header; returns rows, bytes and the `Content-Disposition` file name. |
| `listedByMark`, `expectDerivedMatchesList` | Every page of the staff Product list for a mark; the file holds exactly those ids and each row's derived cells equal `expectedDerived` of its list entry. |
| `asRecords`, `tamper`, `rebuild` | Turn exported rows into import records, edit cells by Product id (an unknown id throws), and rebuild a CSV (with BOM) or XLSX on the exact header; XLSX options (`XlsxOptions`) add a formula with a cached value, hidden columns or numeric cells. |
| `expectNoDerivedProblem` | No import problem names a `derived.*` column. |
| `discountSnapshot` | ACTIVE and SCHEDULED Discounts whose id or target is in the given ids, sorted, deep-copied, without `productCount` (it counts the Category's Products, which a test may change without touching a Discount). |
| `priceSnapshot`, `PriceState`, `f4Ids` | Per Product: `sellingPrice`, `mrp`, `effectivePrice`, `appliedDiscount`, `version` and the number of `PRICE_CHANGED` history entries; the ids an F4 snapshot covers. |

Used by [`catalogExportDerivedApi.spec.ts`](catalogExportDerivedApi.spec.ts.md) and [`catalogExportDerivedUi.spec.ts`](catalogExportDerivedUi.spec.ts.md). Contract: [ticket-22.01-e2e.md](../../ticket-22.01-e2e.md).
