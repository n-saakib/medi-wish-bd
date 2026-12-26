# `tests/browser/launchCatalog.spec.ts`

Source: [`../../../tests/browser/launchCatalog.spec.ts`](../../../tests/browser/launchCatalog.spec.ts)

Ticket 56 case **E2E-56-03**: from the catalog file to an accepted Order, one test, 240 s. Tagged `@chrome-only @t56 @t56-T3 @regression` and one `@cross-NN-56` tag per joined ticket (14, 15, 16, 17, 19, 20, 21, 22, 23, 25, 30), so the `msedge` project leaves it out. It is one test because every claim needs the same Product and Order.

| Step | What it proves |
| --- | --- |
| A Moderator imports a CSV | The row becomes an inactive Product with no selling price, although the file holds one. |
| Staff prepare it (API) | Priced at 200.00 (MRP 250.00), activated, given a picture, a 10 % Product Discount and a 35.00 flat Category Discount. |
| A guest searches, opens the Product and adds two | Card and page show 165.00 (the larger saving wins); this Product's picture is on the card, the gallery (decoded) and the cart line. |
| The guest places the Order | Summary 330.00, saving 70.00, total 347.25; the stored line holds the accepted name, Sale Unit, prices and Category Discount. |
| Staff change everything (API) | New price, ended and edited Discounts, new name and Sale Unit, deactivated; the public Product page answers `404`. |
| The guest tracks the Order | The tracking page and the `current` answer show what was accepted; the stored Order is unchanged. |
| A Moderator exports the catalog | The one row holds the new state and derived price (228.80); the file holds no Tracking Number, password, recipient, staff username or the browser Moderator's email or mobile. |

Local helpers: `expectPicture` (the image goes through the optimizer with this picture's public URL) and `expectDecoded`. The other helpers are the support files of the catalog, import, export, image, Discount, search, cart, checkout, tracking and staff Order suites. The spec's own tracking-page checks are boolean (`expectTextHolds`) for the whole page and the totals, and otherwise read only the Product line, so a failure prints no Tracking Number or recipient. Deviations are listed in [ticket-56-e2e.md](../../ticket-56-e2e.md). Written 2026-12-26.
