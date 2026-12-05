# `tests/browser/catalogExportDerivedApi.spec.ts`

Source: [`tests/browser/catalogExportDerivedApi.spec.ts`](../../../tests/browser/catalogExportDerivedApi.spec.ts)

Ticket 22.01 derived price and Discount columns through the real API (browser test plan §5.1–5.3). Every test is tagged `@t2201` and `@t2201-T<n>`, makes its own fixture F4 (or smaller synthetic data) with a unique mark, and starts with a positive control that holds only once 22.01 exists: an export answering `200` with the 20-column header (`expectExportWorks` or `exportedFile`). Import cases export first, so before the feature they fail on that header, not on the import.

| Acceptance IDs | Observable coverage |
| --- | --- |
| E2E-2201-01/02/04, `@t2201-T2` | CSV and XLSX carry the five `derived.*` columns after the 15 stored ones, as string cells; absent values are empty, never `null`. |
| E2E-2201-03, `@t2201-T5` | Every derived value equals the staff Product list and the hard-coded F4 expectation. |
| E2E-2201-05/06/08, `@cross-16-2201` | Greatest saving wins (after DP becomes 15.00 flat it beats A's 10 %), an over-price flat Discount is skipped, HALF_UP rounding; the next export follows a Discount update and end, and ignores a Discount starting tomorrow; values and the file name are for the Asia/Dhaka business date. |
| E2E-2201-07, `@cross-14-2201` | Price and catalog changes move the derived values. |
| E2E-2201-09, `@security` | Derived cells keep exact decimals and are never formula-guarded; text columns still are. |
| E2E-2201-10 | Filters choose rows, never their values: Category Q, `INACTIVE`, `NEEDS_PRICE` and `ACTIVE` each give their pinned F4 Products (D/E, F, C, A/B/D/E/G), the same ids in the same order as the list, with the unfiltered derived cells. The keys are pinned because the export and the list share one query, so a filter bug would otherwise pass in both. |
| E2E-2201-11/12, `@t2201-T6`, `@security` | A Moderator gets the same values the staff routes already show it; anonymous, Customer, demoted and revoked tokens are refused exactly as before (12 is `@cross-08-2201`). |
| E2E-2201-13/19, `@regression`, `@cross-21-2201` | An exported file with Discounts imports again unchanged for both roles and formats; the import template and problem columns still use the 15 stored names. |
| E2E-2201-14/15, `@security` | Edited derived cells on A and B plus a real description edit on A (Admin CSV; Moderator XLSX with the derived money cells written as numbers, as Excel writes them, e.g. `45`): `derivedCellsIgnored` 2, one update, prices and Discounts unchanged apart from A's version, one product change. After DP becomes 15.00 flat the replay still returns the stored report (count 2, where a recount would give 3). |
| E2E-2201-16, `@security` | A new row with derived cells and no price is created `NEEDS_PRICE` with no Discount, for both roles (count 1). |
| E2E-2201-17, `@security` | An XLSX formula `=45*2` (cached `90`) in A's derived price with a hidden derived column counts 1; text and `=1+1` in CSV derived cells count 2; nothing is refused or applied. The same formula in `sellingPrice` is still a `FORMULA` problem. |
| E2E-2201-18, `@security` | All five, a subset, or mixed-case derived headers placed first are ignored; a duplicate derived header, `derived.foo`, `effectivePrice`, `appliedDiscount` or a valued blank header is `IMPORT_COLUMNS_INVALID`. |

Helpers: [`catalogExportDerivedSupport.ts`](catalogExportDerivedSupport.ts.md), [`catalogExportSupport.ts`](catalogExportSupport.ts.md), [`catalogImportSupport.ts`](catalogImportSupport.ts.md). Contract: [ticket-22.01-e2e.md](../../ticket-22.01-e2e.md).
