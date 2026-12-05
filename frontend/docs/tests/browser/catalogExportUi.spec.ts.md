# `tests/browser/catalogExportUi.spec.ts`

Source: [`tests/browser/catalogExportUi.spec.ts`](../../../tests/browser/catalogExportUi.spec.ts)

Ticket 22 export from the staff Products page in the real browser against the real test API (browser test plan §4.2). Every test's positive control is the **Export** button. Export requests are watched with `page.on('request')` (CORS preflights left out); delays use `page.route` with `route.continue()`. E2E-22-29 fails only the first export `GET` behind a one-shot flag and keeps the route registered; calling `page.unroute` inside the handler raced Playwright's route handling ("Route is already handled").

| Acceptance IDs | Observable coverage |
| --- | --- |
| E2E-22-20, `@t22-T7`, smoke | An Admin filters by category, sees “3 products match the applied filters.” with CSV selected, downloads `medi-wish-catalog-YYYYMMDD.csv` with the fixture rows; the dialog closes and the page status says “Export downloaded.”. |
| E2E-22-21, `@t22-T7` | Keyboard only: Enter opens with focus inside the dialog, ArrowDown picks Excel, Enter downloads one `.xlsx`, focus returns to Export; Escape closes with no request. |
| E2E-22-22, `@t22-T7` | Dialog name, Format group with two radios, 44 px Export, radio cards, Download and Cancel; while a delayed request is pending the dialog status reads “Preparing export…” and Cancel is disabled. |
| E2E-22-23, `@t22-T7` | At 360 × 740 and 1280 × 800 the page has no horizontal scroll and the open dialog and its controls fit the viewport. |
| E2E-22-24/25, `@t22-T3` | Only the applied search and status and the chosen format are sent (no `page`, `size` or unapplied text); a Moderator's file equals the Admin API file, whose header is the 20-name `HEADERS`. |
| E2E-22-26/27, `@t22-T3` | Export is disabled when nothing matches and Cancel sends nothing; a double click sends one request and saves one file with the 20-name header. |
| E2E-22-28/29, `@t22-T6` | A demoted Admin sees the shared denial alert with no download and a usable button; a one-off `500` shows the generic error and a retry downloads. |

Helpers: [`catalogExportSupport.ts`](catalogExportSupport.ts.md). Commands and status: [ticket-22-e2e.md](../../ticket-22-e2e.md).

Since Ticket 22.01 E2E-22-25 and 22-27 also assert the 20-column header (they had compared no header), so they follow the extended schema like the other file checks ([ticket-22.01-e2e.md](../../ticket-22.01-e2e.md)).
