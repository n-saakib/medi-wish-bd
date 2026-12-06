# `tests/browser/accountCartRegression.spec.ts`

Source: [`../../../tests/browser/accountCartRegression.spec.ts`](../../../tests/browser/accountCartRegression.spec.ts)

Ticket 24 T6 browser regressions. The backend halves, S-1, S-3, S-4, C-1 to C-3 and Rec-1 to Rec-3 are in the `bd.mediwish.cart` ITs; the guest regression R-4 is the updated [`cartRegression.spec.ts`](cartRegression.spec.ts.md).

- **R-1** (`@cross-03-24`): after one merge, three reloads, two access-token expiries (a `401` then a retried read, with a positive control that a `401` did occur), returning to the tab, sign-out and sign-in again leave the quantities, the single `cart_merges` row and the single answered merge request unchanged.
- **R-2** (`@security`): in one tab Customer K's cart is never shown to Customer L: after sign-out, while L's cart read is held, on cards, in the header and on `/cart`; a session ended elsewhere leaves an empty guest cart and copies nothing into web storage. A second test: a guest line added after a session ended merges only into whoever signs in next.
- **R-3**: a tab whose `sessionStorage` was copied replays the merge (`replayed: true`, quantities once); a separately filled tab has another `mergeId` and merges as a second selection; the first tab shows the result on return. A second test: the `mergeId` changes on add, quantity change and removal, not on a quote or a reload.
- **S-2** (`@security`): a tampered `mediwish.cart` (`price` key, quantity 500, bad id, unknown UUID, malformed `mergeId`, a `userId`) sends a fresh UUID and only the valid `productId`/`quantity` lines; `/cart` shows server prices and names the unknown Product as not added. A tampered `mediwish.cartMerge` is never executed or turned into elements; malformed values are not shown; no forged text is sent to the API.
- **Rec-4** (`@cross-03-24`): of two cart reads answered out of order the newer is shown; a read answered after a newer command does not undo it; a command answered after sign-out shows and stores nothing.
- **E4** (`@cross-03-24`): a Product added while the session restore is still held is a guest line, then merged once the session exists.
- **E13**: five rapid Increase presses send only absolute, rising quantities and end at the pressed value; while a command is held the summary is busy, shows no stale total and no second command is sent; − at 1 sends a `DELETE`, never quantity 0 (the recorded `DELETE` is polled: the server read can see the commit before the page's `response` event arrives).

Category names avoid the catalog pager's words: the run shares one schema, and a "Next …" category row would also match the categories page's loose `Next` button locator in `catalogUi`.

Tags: `@t24`, `@t24-T6`, `@regression`. Written test-first on 2026-12-05.

Ticket 25 (`@cross-24-25`, added 2026-12-06): R-1 ends by placing an Order with a typed address from `/cart` → **Checkout**; the account cart is then empty with still one merge; after a reload that reads the account cart again, `/checkout` shows the empty cart and the header 0, no further merge request is sent and no guest cart reappears. Fails until Ticket 25 exists.
