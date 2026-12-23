# `browser/revisionSupport.ts`

Source: [`../../../tests/browser/revisionSupport.ts`](../../../tests/browser/revisionSupport.ts)

Shared helpers for Ticket 39 (support-agreed Product removals and quantity reductions), not a spec. The contract (`POST /api/staff/orders/{orderId}/revise`, body `{version, changes:[{line,quantity}], note}`), the oracle `expectedRevisedTotals` (accepted unit price times new quantity, no rounding, mismatched lists rejected), the lazy copy objects `reviseCopy` and `contentsCopy`, fixtures (`seedRevisionProducts` returns `{categoryId, pack, flagged, plain, packDiscount}`; `accountRevisionOrder` kinds `threePack`, `twoPackOnePlain`, `flaggedTwoPackTwo`, `plainThree`; `guestRevisionOrder`, `revisedOrder`), SQL readers (`revisionRows`, `storedRevisionNumber`, `revisedOutboxCount`), refusal checks, request matchers (`isRevisionRequest`, `countRevisionCalls`) and page objects (`reviseUi`, `reviseInPage`, `approveRevisedInPage`, `contentsUi`, `revisedLinesUi`, `expectRevisedCustomerView`).

`reviseUi` matches the new-total and review-again lines as part of the dialog's polite live region (plan 10.1 allows one region for both); `contentsUi.rows` counts every Contents line. The quantity inputs are numeric text inputs (role `textbox`; the note is the dialog's only textarea), so `inputs` matches the dialog's `input` elements.

Assumed copy parameter names (the implementation must use them or this page and the helper change together): `newQuantityLabel` {product}; `noteCount` {count}; `newTotal` {total, was}; `save` {revision}; `contents.current` {revision}; `contents.change` {from, to}; `historyEntry.revision` {revision, changes, time, actor}; `historyEntry.agreement` {note}; `historyEntry.reducedChange` {name, change}; `historyEntry.removedChange` {name}; `historyEntry.changeSeparator` (no arguments); `approveContents` {revision}; `lines.reduced` {original}; `originally` {total}.

`seedRevisionProducts` also returns the Admin Discount (`packDiscount`). Written test-first on 2026-12-13 ([`ticket-39-e2e.md`](../../ticket-39-e2e.md)).
