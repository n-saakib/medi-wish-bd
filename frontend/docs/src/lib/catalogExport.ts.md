# `src/lib/catalogExport.ts`

Source: [`src/lib/catalogExport.ts`](../../../src/lib/catalogExport.ts)

## Purpose

Ticket 22 HTTP boundary for the staff catalog export: it asks `GET /api/staff/products/export` for one CSV or XLSX file of every Product matching the applied Products-list filters and saves it in the browser.

## Exports

- `ExportFormat` is `'csv' | 'xlsx'`.
- `exportPath(format, filter)` builds `/api/staff/products/export?format=…` with `format` first, then `q`, `categoryId`, `status` and `reviewRequired=true` only when set. `page` and `size` are never sent: the export always holds every matching row.
- `createCatalogExportClient(session).download(format, filter)` sends one authenticated GET through the session's `authenticatedFetch` (shared 10-second limit, one refresh retry). A non-2xx answer becomes the bounded `ApiError` of `boundedError`, so the UI shows the shared error copy. A success whose media type (the `Content-Type` before any `;`, trimmed and lower-cased) is not exactly `text/csv` (CSV) or the spreadsheet type (XLSX), or that has no `Content-Type`, is `INVALID_RESPONSE`; the API's `text/csv;charset=UTF-8` is accepted. A body read failure is `REQUEST_FAILED`. It resolves with the body `Blob` and a file name.
- File name: the quoted `filename` of `Content-Disposition` is used only when it matches `medi-wish-catalog-YYYYMMDD.csv|xlsx` and has the requested extension; anything else (missing, unreadable through CORS, path-like or the wrong extension) becomes `medi-wish-catalog.<format>`. No server text reaches the file system otherwise.
- `saveFile(blob, fileName)` creates an object URL and a temporary `<a download>`, clicks it and removes it. The object URL is revoked after `revokeDelayMs` (10 s), because revoking it synchronously after `click()` can cancel the download in Chromium.

## Boundaries

No logging; the search text travels only in the request URL to the API, as for the Products list. The file is held in memory once as a `Blob`; the export has no row cap (accepted decision D3), and backend resource bounds are recorded by the Ticket 22 backend.

## Reuse

`saveFile` is also used by the Ticket 51 report download ([`ReportsView`](../reports/ReportsView.tsx.md)).

## Verification

`tests/catalogExport.test.ts` (F-1–F-7) covers the path, file name fallback, content-type and error mapping and the delayed revoke. The component flow is covered in `tests/catalogPages.test.ts`; the real API path by the Ticket 22 browser suites ([ticket-22-e2e.md](../../ticket-22-e2e.md)).
