# `tests/browser/catalogExportDerivedUi.spec.ts`

Source: [`tests/browser/catalogExportDerivedUi.spec.ts`](../../../tests/browser/catalogExportDerivedUi.spec.ts)

Ticket 22.01 on the staff pages in a real browser against the real test API (browser test plan §5.4). Each test signs in through the page, creates its data through the API and opens `/staff/products` filtered by its mark. The positive control is the dialog's new hint or a downloaded file with the 20-column header.

| Acceptance IDs | Observable coverage |
| --- | --- |
| E2E-2201-20, `@t2201-T7`, `@smoke` | An Admin downloads a CSV from the dialog; the hint names derived prices; derived cells equal the list. |
| E2E-2201-21, `@t2201-T5` | A Moderator's XLSX equals the Admin's API export and the Moderator's list. |
| E2E-2201-22, `@t2201-T3` | The hint text replaces the Ticket 22 text; at 360 × 740 px the hint and the Download button are both fully in view. |
| E2E-2201-23, `@security`, `@cross-21-2201` | Export, edit derived cells and a description, import on the page: only the description changes, the derived note shows, prices and Discounts stay. |
| E2E-2201-24, `@t2201-T6`, `@regression` | A Moderator re-imports an untouched XLSX: nothing to import, neither note shows, nothing changes. |
| E2E-2201-25, `@t2201-T5` | A Moderator previews a file exported as the Moderator: (1) a derived edit on A and a selling-price edit on B show the derived note for 1 row and the Moderator notice for 1, and the note is not an alert; (2) derived savings edited on A and B show 2 and no Moderator notice; (3) the untouched export and (4) a 15-column template file show no note; (5) an Admin, in a second browser context, imports the two-row file with a description edit and the note for 2 stays with the success result; A's prices are unchanged. |

Helpers: [`catalogExportDerivedSupport.ts`](catalogExportDerivedSupport.ts.md), [`catalogExportSupport.ts`](catalogExportSupport.ts.md), [`catalogImportSupport.ts`](catalogImportSupport.ts.md). Contract: [ticket-22.01-e2e.md](../../ticket-22.01-e2e.md).
