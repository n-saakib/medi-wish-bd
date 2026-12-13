# `browser/revisionSupport.ts`

Source: [`../../../tests/browser/revisionSupport.ts`](../../../tests/browser/revisionSupport.ts)

Shared helpers for Ticket 39 (support-agreed Product removals and quantity reductions), not a spec. Contract constants (`POST /api/staff/orders/{orderId}/revise`, body `{version, changes:[{line,quantity}], note}`, 20-revision cap), the oracle `expectedRevisedTotals` (accepted unit price times new quantity, no rounding, mismatched lists rejected), the copy namespace `revisionCopyKeys` with `missingCopyKeys()`, lazy copy objects (`reviseCopy`, `contentsCopy`, `revisionHistoryCopy`, `customerRevisionCopy`, `deliveryRevisionCopy`), fixtures (`seedRevisionProducts` returns `{categoryId, pack, flagged, plain, packDiscount}`; `accountRevisionOrder` kinds `threePack`, `twoPackOnePlain`, `flaggedTwoPackTwo`, `plainThree`; `plainThreeOrder`, `guestRevisionOrder`, `revisedOrder`), the API client `revisionApi`, SQL readers (`revisionRows`, `storedRevisionNumber`, `revisedOutboxCount`), refusal checks, request matchers (`isRevisionRequest`, `countRevisionCalls`) and page objects (`reviseUi`, `reviseInPage`, `approveRevisedInPage`, `contentsUi`, `revisedLinesUi`, `expectRevisedCustomerView`).

`reviseUi` matches the new-total and review-again lines as part of the dialog's polite live region (plan 10.1 allows one region for both); `contentsUi.rows` counts every Contents line.

Assumed copy parameter names (the implementation must use them or this page and the helper change together): `newQuantityLabel` {product}; `noteCount` {count}; `newTotal` {total, was}; `save` {revision}; `contents.current` {revision}; `contents.change` {from, to}; `historyEntry.revision` {revision, changes, time, actor}; `historyEntry.agreement` {note}; `approveContents` {revision}; `lines.reduced` {original}; `originally` {total}.

`seedRevisionProducts` also returns the Admin Discount (`packDiscount`) so E2E-39-11 can end it. Written test-first on 2026-12-13 ([`ticket-39-e2e.md`](../../ticket-39-e2e.md)).
