# `tests/catalogPages.test.ts`

Source: [`tests/catalogPages.test.ts`](../../tests/catalogPages.test.ts)

Mounted jsdom coverage for staff catalog UI with synthetic session and API responses. It checks new-product loading failure/retry, failed-create draft preservation, field boundaries and required errors (with one message text), Equipment create body, an existing inactive category, Moderator read-only pricing, no-op catalog and pricing saves, stale update handling for the details and pricing forms, a pending pricing submission, zero-money and empty-selling-price rejection, clearing a mixed-scale selling-price error after correcting only MRP (amounts typed in Bangla digits and sent Latin), clearing the activation price error after pricing succeeds without losing the catalog draft, price-version reuse, not-found for a malformed id (no Product request) and a `404`, every history line with its Dhaka-local time and original API instant, product list formatting/paging/empty/error states, and category duplicate/rename/stale/paging/current-page refresh and held-save editor guards. Mounted copy regressions verify unset price/MRP and exact status choices. These protect the fixed acceptance strings rather than changing the product policy. Held-response regressions check that both forms lock during catalog and pricing saves and that a second submit sends nothing, then unlock with drafts preserved after a success (which takes focus) or a failed pricing save; a failed create also restores its kind and draft controls, and the held category editor sends one update. The real browser suite covers navigation, access, keyboard and layout behavior.

The post-save category reload is held pending in a mounted regression: the success notice remains while outdated rows/paging are replaced by loading, then the renamed row appears after the held response settles.

Product-create response-loss regressions use a stateful API boundary: the first POST stores the Product before rejecting transport, an identical retry returns it, and an edited retry must retain the UUID, refuse duplication and preserve the entered draft until the operator selects Reload.

Category-create response-loss regressions similarly commit a synthetic category before transport fails. Identical retry recovers it and refreshes the list; edited retry retains the UUID and entered name, shows bounded generic error copy, and offers Reload to close the editor and refresh the stored category without creating another one.

Mounted design regressions verify status text and chip tone for the Needs price state on the list and editor, the Review information tone and the Inactive Category state. These assertions preserve readable text alongside color.

On 2026-10-07 the focused file passed 43/43 tests after the new list and editor/category tone regressions demonstrated failures against the old chip-brand rendering. The complete frontend verify gate passed 354 units in 17 files, lint, types and production build; browser checks remain separate.

On 2026-10-08, pager regressions simulate the total shrinking while navigating: both lists show truthful empty-page copy, preserve Previous, disable Next, and display the actual row range after going back. A numeric-column regression checks the MRP and Price headings and cells use the design alignment style. Pager and numeric regressions failed before their fixes; all 49 catalog component tests then passed.

The complete frontend verification also passed on 2026-10-08: lint, TypeScript, 360 unit tests in 17 files, and the production build. Browser and live integration evidence are recorded separately.

Accessibility regressions (2026-10-08): both lists keep the page and keyboard focus in the pager while Next loads the last page; a server price-required refusal focuses Active once the form re-enables; a created Product shows one focused confirmation on its own page and not on a later visit; category duplicate names focus the name field, the saved notice takes focus, and stale Reload focuses the heading on both editors; Edit controls carry `Edit {name}` labels. These failed against the previous components (11 failures) and the focused file then passed 81/81.

UX regressions (2026-10-08): the history time reads exactly `27 Sep 2026, 5:00 pm`; an MRP removal names it; malformed and edit pages link back to Products and not-found is the heading; zero, too-large, malformed and leading-zero amounts get the range or format message without a request; spaces around amounts are trimmed before sending. All seven failed before the change.

Closing-pass regressions (2026-10-08): the confirmation is focused after a catalog or pricing update re-enables the form and after unchanged catalog and pricing saves; the Product and Category stale warnings take focus; a Moderator's price-required message names an Admin, is focused on Active and sends nothing; Moderator price inputs are described by the pricing note; both tables are named; Add category and Edit focus the name field, which sits outside the table, and Cancel returns focus to the opener. All 12 new or extended cases failed against the previous components.

Ticket 15 answers the real image-list request in the shared session fixture with an empty accepted list. The editor integration test verifies that Images appears on existing Products and is absent on the create form, while preserving the existing catalog/Pricing assertions.

## Ticket 16

Ticket 16 fixtures keep effectivePrice aligned with synthetic pricing responses. Mounted tests verify both chip forms, the no-discount dash, exact percentage/flat editor copy (the editor has no role branch there), absence of the no-discount editor line, derived started/ended/actor history, and the Moderator permission note.

## Ticket 22

The nested `Products export` block (inside `catalog lists`) stubs `showModal`/`close`, the object-URL functions and anchor clicks, and answers `/api/staff/products/export` with a synthetic file. F-8 Export is disabled while loading and for an empty catalog; F-9 the dialog for 3 Products shows the title, the count sentence that describes it, Format legend, CSV selected and the hint; F-10 after applying search and status, a typed but unapplied search is ignored and Excel sends exactly `format=xlsx&q=…&status=…` without router changes; F-11 two clicks inside one `act`, before the disabled state renders, send one request (the pending guard), and the held request shows the busy text in the button and the dialog status, disables every control and ignores a later click, Cancel and Esc (the `cancel` event is default-prevented); F-12 success saves once, closes, focuses Export and announces “Export downloaded.”; F-13 a `403` keeps the dialog open with the shared denial alert, which takes focus, a `500` shows the general error, and the retry succeeds; F-14 Cancel and Esc close without a request. Further cases: reopening after Excel was picked, refused and cancelled starts with CSV, without the alert and with Download enabled; a native `close` while pending reopens the dialog and the download completes, and without a pending request it returns focus to Export and lets the dialog open again; a page left while the request is held saves nothing when the file arrives (the unmount guard). Since Ticket 22.01, F-9 expects the hint "Exports catalog fields and today's derived prices; no customer or order data."

The shared session fixture answers image-list GETs before custom Product replies, so every existing-Product case, including the Ticket 16 display scenarios, receives the accepted empty image list without falling through to an unrelated reply.

Ticket 21 checks that the Products heading has the "Import" link (`btn btn-secondary`, `/staff/products/import`) before "New product".
