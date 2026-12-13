# `tests/browser/accountOrdersPages.spec.ts`

Source: [`../../../tests/browser/accountOrdersPages.spec.ts`](../../../tests/browser/accountOrdersPages.spec.ts)

Ticket 33 T5 page specs against the real jar, PostgreSQL and the built Next server:

- **E2E-33-01 (I1):** a guest places G1 with mobile M (the guest Order placed view has no My orders link); K registers with M and sees the empty state after a `200` with `totalItems: 0`; the empty state and the list each show "Ordered as a guest? **Track it here**" linking to `/track` (Ticket 30, 2026-12-08); K places A1 and follows My orders from Order placed; a signed-out context places guest G2 with M and K places A2 through the API. The reloaded list shows exactly A2 then A1 with no pager; A1's details (`/account/orders/<id>`, id by `orderIdOf`) survive a reload with the same page text and Back returns. A random UUID shows Order not found (heading focused) after a `404`, before and after a reload. G1 appears in nothing recorded after registration, G2 nowhere; both guest rows are unchanged (`orderSnapshot`); K owns exactly A1 and A2.
- **E2E-33-02:** 23 Orders page as 20 and 3 in the API's order; Next keeps the URL, disables Next and moves focus to Previous; Previous returns; after Next and a reload page 1 shows (D13). History requests carry only `?page=0` and `?page=1`; another Customer's Order is on no page.
- **E2E-33-03:** in a Los Angeles browser, K places a discounted A × 2 and B × 1 to saved address S; after the Admin reprices and renames A, ends its Discount and deactivates B, and K edits S, the details still show the stored lines, Delivery and Total, the Dhaka date line and the "Placed" chip; the closed disclosure opens to S as placed. The API detail passes `expectOrderDetail` with a positive saving; the page's only button is Ticket 38's **Cancel order** (a Placed Order under the default cutoff is `SELF_SERVICE`), with no saving row or refund/payment text, and the read-only tracker for its status.

Tags: `@t33`, `@t33-T5`, and `@cross-02-33`, `@cross-12-33`, `@cross-14-33`, `@cross-16-33`, `@cross-25-33` as listed in [ticket-33-e2e.md](../../ticket-33-e2e.md). Written test-first on 2026-12-07: each test fails at its first positive control (`/account` has no **My orders** link; `/account/orders` answers 404).

Ticket 41 (2026-12-10): the old "no progress tracker" assertion is replaced by `expectTracker` for the Order's stored status (the read-only Ticket 41 tracker; full coverage in E2E-41-06).
