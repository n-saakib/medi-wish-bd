# `src/catalog/ProductExportDialog.tsx`

Source: [`src/catalog/ProductExportDialog.tsx`](../../../src/catalog/ProductExportDialog.tsx)

## Purpose

Ticket 22 modal that exports the Products matching the applied list filters as one CSV or Excel file. [`ProductList`](ProductList.tsx.md) owns it; props are `open`, the applied `filter`, the matching `total`, `onClose` and `onDone`.

## Behavior

- A native `<dialog className="profile-dialog">` named by its heading **Export products** and described by the scope paragraph (`aria-describedby`), opened with `showModal()` and closed with `close()` when `open` changes (an already closed dialog is not closed again, so it can stay mounted).
- Content, top to bottom: the heading; “N product(s) match the applied filters.”; a **Format** fieldset with two `.choice` radio cards in a `.grid-2` (CSV checked by default, Excel (.xlsx)), the checked card marked `is-selected`; the hint “Exports catalog fields and today's derived prices; no customer or order data.”; an error slot; **Download export** (primary, download icon) and **Cancel** (ghost).
- Every opening resets the format to CSV and clears the busy and failure states (state adjusted during render, not in an effect).
- **Download export** sends one request with the filter minus `page`/`size`. A `pendingRef` guard ignores repeated clicks. While busy, both radios, **Cancel** and **Download export** are disabled, the button reads “Preparing export…”, and a sibling visually hidden `role="status"` paragraph carries the same text (empty otherwise).
- Success saves the file once through `saveFile`, then calls `onDone` and closes. Failure shows the shared `errors` copy in a focused danger alert (for example “You don’t have permission to do that.” on `403`) and re-enables **Download export** for a retry.
- **Cancel** and Esc (`cancel` event, default prevented) close only when no download is in flight; the native dialog closes before `onClose`, releasing the inert background before the opener takes focus.
- Chromium can close a modal natively (a repeated Esc after a prevented cancel). The dialog's `close` handler then reopens it with `showModal()` while a download is pending, so the busy state and its result stay visible; otherwise, if the parent still has it open, it calls `onClose` so **Export** can open it again.
- A `mounted` ref stops a response that arrives after the page was left: nothing is saved and no callback or state update runs.

## Boundaries

All copy comes from `catalog.export*` keys and `errors`. The design's separate “Catalog import and export” page and its Products selector are not built (accepted decision D1): the scope is the applied list filter.

## Verification

`tests/catalogPages.test.ts` F-8–F-14 plus the reopen-reset, double-click, native-close and description cases mount the real page with a fake API; browser cases E2E-22-20–29 run it against the real API in Chrome and Edge ([ticket-22-e2e.md](../../ticket-22-e2e.md)).
