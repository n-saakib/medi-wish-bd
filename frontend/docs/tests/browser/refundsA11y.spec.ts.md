# `tests/browser/refundsA11y.spec.ts`

Source: [`../../../tests/browser/refundsA11y.spec.ts`](../../../tests/browser/refundsA11y.spec.ts)

Ticket 35 E2E-35-21 accessibility and layout ([`ticket-35-e2e.md`](../../ticket-35-e2e.md)). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t35`, `@t35-T7`, `@a11y`, `@compat`.

Keyboard-only request, approve and reject (the Refunds tab, the Decision group moving with the arrow keys, the primary label following the choice); labelled fields, alerts described by their fields, Escape returning focus without sending, polite announcements, state as text; the cap-0 dialog (the Approve radio disabled with its reject-only hint and no Amount, the rejection sent and `REJECTED`) and the floor dialog; the Refunds tab's caption only present and not blank (its wording is the implementer's), the primary read as starting with "Approve" before an amount is typed; the tab's 44 px target and 375 px overflow measured on the tab itself; 44 px targets and the amber focus ring; no horizontal overflow at 375 px (account detail in each chip state, guest tracking, the Refunds tab, staff detail, both dialogs with errors) and an intact 1280 px layout.

Written test-first on 2026-12-13; not yet run against a server.

Code review round 4: the Refunds-tab order check filters the page's tab labels to the planned list (Cash to record, Refunds, Failed messages, All in that order), so a misplaced tab fails; the five polite-announcement steps match the exact notice ("Refund request sent.", "Refund approved.", "Refund request rejected.").

Ticket 36 (2026-12-14): the planned tab order now places **Refunds to send** after **Refunds** and before Messages.
