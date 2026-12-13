# Ticket 38 E2E and higher-level tests

Cancel an eligible Order under the current Admin cutoff. Worktree `worktrees\ticket-38-cancel-policy`, branch `ticket-38-cancel-policy`.

**Authority.** Case content, ids, tags and commands are owned by the ticket's `38-e2e-test-plan.md`; the behavior contract (routes, payloads, §5 matrix, §10 copy) by `38-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/38 - Cancel an eligible Order under the current Admin cutoff/`). On any conflict the implementation plan wins and this page is updated. Backend ITs live under `backend/` and are recorded in the [backend index](../../backend/docs/index.md).

## Cases and specs

| Case | Spec | Proves |
| --- | --- | --- |
| API-38-01 to API-38-03 | [`cancellationApi.spec.ts`](tests/browser/cancellationApi.spec.ts.md) | exact projections, denied paths, the single-cause refusal matrix (Chrome only) |
| E2E-38-01 to E2E-38-07 | [`cancellationPages.spec.ts`](tests/browser/cancellationPages.spec.ts.md) | customer and guest cancels, the Admin cutoff and its history, staff support cancellation, stale pages, invalid reasons, wrong actors |
| E2E-38-11 to E2E-38-15 | [`cancellationRegression.spec.ts`](tests/browser/cancellationRegression.spec.ts.md) | cutoff changes move no Order, cancel × pickup, double submit and lost answers, private data, guest access ended by regeneration |
| E2E-38-20 | [`cancellationSmoke.spec.ts`](tests/browser/cancellationSmoke.spec.ts.md) | smoke (Sanity) |
| E2E-38-21 | [`cancellationA11y.spec.ts`](tests/browser/cancellationA11y.spec.ts.md) | keyboard, labels, announcements, 44 px targets, 375/1280 px |
| E2E-38-30 | [`cancellationDemo.spec.ts`](tests/browser/cancellationDemo.spec.ts.md) | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-38-01 | [`cancellation.integration.test.ts`](tests/cancellation.integration.test.ts.md) | both halves of the Node failure path |

Helpers: [`cancellationSupport.ts`](tests/browser/cancellationSupport.ts.md), unit-checked by [`cancellationSupport.test.ts`](tests/cancellationSupport.test.ts.md). Edited for Ticket 38: [`orderHistorySupport.ts`](tests/browser/orderHistorySupport.ts.md) (`cancellation` key), [`guestTrackingSupport.ts`](tests/browser/guestTrackingSupport.ts.md), [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md) (`byCustomer` and the cancel note), their unit tests, and E2E-32-04 in [`guestPasswordEmailPages.spec.ts`](tests/browser/guestPasswordEmailPages.spec.ts.md) (two settings cards, cutoff first).

## Isolation

The cutoff is global: every test that changes it runs inside `withCutoff`, which asserts the default first and restores it in `finally` (Playwright runs with one worker). Audit checks are deltas or compare with `cutoffAudit()`. Staff queues are global, so Orders are named by Tracking Number. Copy is read from `messages/en.json`; the support line is matched by its key's text, never by a phone number.

## Deviations from the plan

- The staff copy namespace is `staffOrders.cancelOrder.*`, not `staffOrders.cancel.*`: `staffOrders.cancel` is already the string "Cancel" used by existing dialogs. Implementation plan C20 now lists the leaf keys of `cancellationCopyKeys` as the T3 contract.
- E2E-38-06 requires a visible element named by the reason's `aria-describedby` whose text is `staffOrders.cancelOrder.reasonInvalid.required` (the `noteProblem('')` message), so the `{count}/500` counter alone cannot satisfy it; E2E-38-21 checks `aria-invalid` and a non-empty description.
- A DeliveryPerson's refusal on `/admin/settings` and a staff Order URL is the existing redirect to `/account` (`useSessionRedirect('staff')`); E2E-38-07 asserts it before the absences.
- A deleted Admin's Change history cell shows the existing `staffOrders.formerStaff` copy.

## Verification

Written test-first on 2026-12-13. `npx tsc --noEmit` and `npx eslint tests --max-warnings 0` are clean. The edited support unit tests pass (with `TEST_DB_HOST`/`TEST_DB_PORT`); `cancellationSupport.test.ts` fails its copy-key case until the implementation adds the `en.json` keys. No Playwright or Node integration run yet: the specs fail at their first positive control until the feature lands.
