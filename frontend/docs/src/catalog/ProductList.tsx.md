# `src/catalog/ProductList.tsx`

Source: [`src/catalog/ProductList.tsx`](../../../src/catalog/ProductList.tsx)

The staff Products page. It loads a bounded product page and all active category options, applies search/category/status/review filters only when the user submits Apply, and resets paging on filter changes. Rows show names, generic/strength/manufacturer context, category, Sale Unit, MRP, price, Review flag, status and Edit. BDT strings are formatted without numeric conversion. Empty catalog, no matches, loading and failed request states are explicit; stale async results cannot overwrite a later request.

The table scrolls within its card at narrow widths. Buttons and links use the shared 44 px styles. `tests/catalogPages.test.ts` covers a real mounted page with synthetic API responses.

Unset amounts show the accepted “Not set” copy. Status choices distinguish “Any status” and “Needs price (not purchasable)” from the shorter row status chips; all copy comes from messages.

Status labels use the static design tones: Active uses the success green chip, Needs price uses warning amber, Inactive uses the neutral base chip, and Review uses the information blue chip. Text remains present in every chip.

Money headers and cells use the design numeric style for right alignment and tabular figures. Nonempty page ranges count the rows actually returned. An empty page with a positive total says No products on this page instead of displaying an inverted range; Previous remains available to return to existing results.

Accessibility correction (2026-10-08): Previous and Next keep the current rows and pager mounted while the next page loads, and [`usePagerFocus`](../shell/usePagerFocus.ts.md) keeps keyboard focus in the pager when the pressed button becomes disabled on the first or last page. The range text is a polite live region, and each Edit link is named `Edit {product}`.

Closing-pass fixes (2026-10-08): the table is named `Products`.

## Ticket 16

The Discount column renders the server-selected Category/Product percentage or flat chip, or a dash when none applies. Ordinary price fields retain their existing meanings; effective prices are read from the API.

## Ticket 21

The Products heading row has a second link, "Import" (`btn btn-secondary`), to `/staff/products/import`, before "New product".

## Ticket 22

The heading holds three actions in one wrapping `.row`: **Import** (Ticket 21), **Export** (secondary, download icon) and **New product**. Export is disabled while the list loads, after a failed read and when no Product matches. It opens [`ProductExportDialog`](ProductExportDialog.tsx.md) with the **applied** filter (typed but unapplied inputs are never exported) and the list's total. Closing the dialog returns focus to Export; a successful download sets a visually hidden page-level `role="status"` to “Export downloaded.”, cleared when the dialog is opened again. No URL or router change is made.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.
