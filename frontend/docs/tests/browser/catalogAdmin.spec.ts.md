# `tests/browser/catalogAdmin.spec.ts`

Source: [`../../../tests/browser/catalogAdmin.spec.ts`](../../../tests/browser/catalogAdmin.spec.ts)

## Purpose

The staff catalog pages (`/staff/products`, `/staff/categories`, and who reaches `/staff/products/import`) in the real browser against the packaged API and PostgreSQL.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-14-04, 14-05, 21-14 | Chrome | Visitors go to `/sign-in` and Customers to `/account`, with no file input on the Import page; pages are `no-store`; Admins and Moderators get their links in order; page titles; a Moderator reaches Import from Products. |
| E2E-14-31 | both | A Moderator adds, renames and deactivates a category; blank and duplicate names are linked to the focused field; no delete control. |
| E2E-14-33, `@smoke` | both | A Moderator creates and edits a Medicine and never sets its price; an Admin prices and activates it; a price above MRP is refused; history names the Admin; the API log holds responses but no product text, search or price. |
| E2E-14-37 | Chrome | Two tabs: the second save is stale, Reload shows the first, then the save works. |
| E2E-14-39 | both | 22 Products: chips and their colours, keyboard paging, status, review and category filters, no match; searches stay out of URLs and console. |
| E2E-14-44 | Chrome | An Admin page whose role is removed mid-session is refused pricing and nothing changes. |
| E2E-14-41 | both | Keyboard only: create, price, activate, edit and deactivate Equipment; history stays; labels and 44 px targets. |
| E2E-14-42 | both | List, editor, categories and the export dialog at 360/375 px and 1280 px. |

## Data and limits

Data is synthetic with a fresh token per test; the run's schema is shared, so rows are found by search or paging. Helpers: [`catalogSupport.ts`](catalogSupport.ts.md), [`catalogExportSupport.ts`](catalogExportSupport.ts.md), [`catalogImportSupport.ts`](catalogImportSupport.ts.md). The log scan reads only what the test itself adds to the API log. API rules (authorization, validation, versions, stored rows) are proved by backend tests.
