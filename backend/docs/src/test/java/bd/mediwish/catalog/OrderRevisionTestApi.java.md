# `OrderRevisionTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderRevisionTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderRevisionTestApi.java)

Ticket 39 IT helper (E2E plan section 5), wrapping `CancellationTestApi`. Written test-first: everything goes over HTTP and SQL, so it compiles before the production classes exist. Revised-Order checks use this helper's own validators because the older ones (`StaffOrderIT.detail`, `CodCollectionTestApi.detail`, `CancellationTestApi.staffDetail`) pin the pre-revision key sets.

- **Contract constants.** Exact key sets of the staff Order (`revision` after `version`, `revisions` after `history`), staff line (`originalQuantity`, `originalLineTotal`), summary (`originalTotal`), revision entry and change, the customer and guest line, and `CUSTOMER_FORBIDDEN_KEYS` (no actor, note, request id or revision list).
- **Products.** `revisionProducts()` seeds a fresh Category per call: a pack Product (Medicine, `Strip of 10 tablets`, 30.00 with a 10% Product Discount, accepted unit price 27.00 and saving 3.00), a Box of 20 capsules Product with `requireValidation`, and an unflagged plain Equipment Product (12.50). `threePackOrder` (pack x3, plain x1), `flaggedMixedOrder` (flagged x2, pack x2), `confirm`, `approve`, `ready`, and `threePackIn` (a three-pack Order taken Out, Failed, Delivered or Returned, so a status refusal has one cause).
- **Commands.** `revise` (raw body, or `{version, changes, note}`), `change`/`changes`/`to`, `body`, `syntheticAgreementNote`, `route`; `revised` (asserts `200`, version +1, last entry note and actor), `refused`/`refusedNow` (assert the status and that no row, version, accepted money fingerprint or notice changed), `pickupGateClosed`.
- **Views and oracle.** `staffDetail`, `accountDetail`, `tracked` validate the shapes and the line and summary invariants; `staffView`, `customerView`, `historyTotal`; `accepted`, `lineOf`, `expected` (the expected totals computed only from the accepted `order_lines` snapshot and the stored fee, never from current prices), `assertRevised`, `assertCustomerRevised` (both pin the fee and `originalTotal`).
- **SQL readers.** `revisionNumber`, `revisionRows` (`RevisionRow`: number, version, totals, note, actor, request id, lines as `n:previous>quantity=total`), `revisionText`, `payable`, `revisionEvents`, `written`, `guestCredentialVersion`, `holdOrder`.

Implementation correction (2026-12-13): `historyTotal` reads the first history page without a `size` key (the history accepts only `page`).

Ticket 43 (test-first): `STAFF_KEYS` now has `cancellationRequest` before `guestAccess`.
