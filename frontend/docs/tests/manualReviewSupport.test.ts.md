# `tests/manualReviewSupport.test.ts`

Source: [`../../tests/manualReviewSupport.test.ts`](../../tests/manualReviewSupport.test.ts)

Unit checks of [`browser/manualReviewSupport.ts`](browser/manualReviewSupport.ts.md) (Ticket 37), with `psql` mocked:

- **Contract:** routes, copy, the counter and the rejection SMS and subject.
- **Reasons:** `javaStrip` strips Java whitespace at both ends only (inner line feeds and a no-break space stay); `reasonUnits` counts UTF-16 units; `syntheticReason` makes distinct reasons within bounds; the forbidden keys cover the review keys and Ticket 33's internal keys.
- **Checks:** `expectReviewBlock`, `expectRejectedOrder` and `expectNoReviewLeak` accept valid input and refuse drift (wrong state, actor, reason, changed totals, a leaked key, state or reason).
- **API client and fixtures:** the approve, reject and queue requests send exactly the documented path and body; `reviewLines` builds flagged, mixed and plain lines.
- **SQL readers:** `reviewRows`, `contentsRevision`, `setContentsRevision` and `moneyFingerprint` send scoped SQL after checking the Tracking Number and schema; `reviewRows` never reads the reason text.
- **Matchers and waiters:** the approve, reject and Review-queue matchers tell their routes apart from confirm and detail on the API origin; the response waiters skip a `401`.

18 tests; run with `npx vitest run --project unit tests/manualReviewSupport.test.ts` with `TEST_DB_HOST` and `TEST_DB_PORT` set as in [`ticket-37-e2e.md`](../ticket-37-e2e.md). Written test-first on 2026-12-09.

`manualReviewCopy.wentThrough` is now the exact string "Your decision went through." (T3).
