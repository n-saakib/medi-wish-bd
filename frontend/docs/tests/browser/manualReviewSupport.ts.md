# `tests/browser/manualReviewSupport.ts`

Source: [`../../../tests/browser/manualReviewSupport.ts`](../../../tests/browser/manualReviewSupport.ts)

Ticket 37 helpers for the manual Order review specs ([`ticket-37-e2e.md`](../../ticket-37-e2e.md)); not a spec. Built on [`staffOrdersSupport.ts`](staffOrdersSupport.ts.md).

- **Contract:** `reviewRoutes` (`approve(id)`, `reject(id)`, `queue(page)` = `?review=PENDING&page=`) and `manualReviewCopy` (the card, its text, **Approve**, **Reject order**, both dialogs, the reason label and `counter(n)` "n/500", **Keep reviewing**, **Keep order**, the live-region texts, "Check the reason and try again.", `rejectionText(tn, reason)` and `rejectionSubject(tn)` for the `ORDER_REJECTED` SMS and email, the customer status "Cancelled", and `wentThrough`, a pattern ending "went through.").
- **Reasons and leaks:** `javaStrip` (Java `String.strip()` whitespace; defined in `staffOrdersSupport.ts` and re-exported), `reasonUnits` (UTF-16 code units), `syntheticReason()`; `forbiddenReviewKeys` and `forbiddenReviewText(reasons)`; `expectNoReviewLeak(text, reasons, what)` refuses any review key, state or reason in a Customer or guest answer.
- **Checks:** `expectReviewBlock(detail, {review, decisions})` compares the review state and each decision's kind, revision, actor and reason as booleans; `expectRejectedOrder(detail, before?)` requires `CANCELLED`, `REJECTED`, unchanged lines, totals, delivery and payment.
- **API:** `reviewApi(session)` with `approve(id, version)`, `reject(id, version, reason)`, `queue(page)` and `raw(method, path, body, headers)`.
- **Fixtures:** `seedReviewProducts(admin, label, prices?)` creates a Category with a flagged (`requireValidation`) and a plain Product; `reviewLines(kind, products, qty)`; `accountReviewOrder`, `flaggedOrder`, `mixedOrder` and `plainOrder` place an account Order through the API; `guestReviewOrder(playwright, kind, products, recipient?)` places a guest Order. Each returns `{trackingNumber, orderId, placedAt}` (guest also `password`).
- **Database:** `reviewRows(tn)` (`order_reviews` rows with decision, revision, Order version, actor, the reason's length only and whether a request id was stored), `contentsRevision(tn)`, `setContentsRevision(tn, n)` (operator seed for E2E-37-16; bumps and returns the version) and `moneyFingerprint(tn)` (accepted values plus the row counts of the money tables). Each reader checks the Tracking Number and the run schema first.
- **Requests and pages:** `isApproveRequest`, `isRejectRequest`, `isReviewQueueRequest` (`RequestMatch`); `approveResponseWhere`, `rejectResponseWhere` (skip a `401`); `countReviewCommands(page)` (`sent(path)`, `all()`, `outcomes(path)`); `reviewUi(page)` extends `staffDetailUi` with the card, the page's **Approve** and **Reject order** (outside the dialog), both dialogs and their controls, the reason field, counter and error, the live regions, the went-through alert and file inputs; `approveInPage`, `rejectInPage` and `historyLine(kind, time, user)`.

Assertion messages name the step or key, never a Tracking Number, id, reason, contact or password. Unit checks: [`tests/manualReviewSupport.test.ts`](../manualReviewSupport.test.ts.md). Written test-first on 2026-12-09.

T3 replaced the `wentThrough` placeholder pattern with the exact copy "Your decision went through.".
