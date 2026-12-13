# `ManualReviewTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewTestApi.java)

Ticket 37 shared IT helper (e2e plan section 5), over `CheckoutApi`:

- **Fixtures.** A flagged MEDICINE Product (`requireValidation` on) and a plain EQUIPMENT Product per instance; `flagged`, `mixed`, `plain` and `place` put account (Customer given) or guest (null) Orders over HTTP and return the id, Tracking Number, guest password and Customer. `flaggedProduct()` makes another flagged Product for flag-edit cases.
- **Commands and reads.** `approve`/`reject` (raw body or version and reason), `approveBody`, `rejectBody`, the checked staff `detail`, `dispatchEligible` (P1: `ReviewState.valueOf(review).permitsDispatch()`), `findInQueue`/`queueItem` paging through a queue, and `customerView` (Ticket 33 detail, or Ticket 30 `current` after a guest lookup, which answers `204` with the access cookie).
- **SQL by Order id.** `orderId`, `version`, `contentsRevision`, `setContentsRevision` (test-only stand-in for Ticket 39, P2: `UPDATE orders SET contents_revision = n, version = version + 1`), `reviewRows`, `statusChanges`, `outboxEvents`, `written` (everything a command may write), `moneyFingerprint` (Order row without status, version and revision, its lines, and the row count of every `refund|collection|payment` table, listed by `moneyTables`).

Synthetic data only; callers never log a reason.

Ticket 40: `moneyFingerprint` also drops the three dispatch columns (`delivery_person_user_id`, `dispatched_contents_revision`, `dispatched_at`), so ready, reassignment and pickup leave the money fingerprint unchanged; `DispatchTestApi` builds on this helper.

Ticket 39 (tests first): `moneyFingerprint` excludes `orders.revision_number` along with the other mutable columns, so the accepted fingerprint stays identical across revisions.
