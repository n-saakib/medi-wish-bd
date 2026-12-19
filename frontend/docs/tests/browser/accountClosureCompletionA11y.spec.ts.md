# `browser/accountClosureCompletionA11y.spec.ts`

Source: [`../../../tests/browser/accountClosureCompletionA11y.spec.ts`](../../../tests/browser/accountClosureCompletionA11y.spec.ts)

**E2E-47-21** (`@t47`, `@t47-T7`, `@a11y`, `@compat`): the closure by keyboard only (Tab to the Password field, type, Tab to **Close my account**, Enter); the labelled field; the `closure.deletion` bullet is one item of the list and comes before the field and the button in document order; 44 px targets; the amber focus ring on the field and the button; the closed outcome on `/` in a focused `role="status"` whose text carries the meaning; the sign-in refusal after closure shown as an alert; no horizontal overflow at 375 px for the form, the closed outcome, the sign-in refusal and the staff detail of a retained Order (a Moderator opens it after the closure), and at 1280 px for the form. Copy is read from `messages/en.json`. Needs no sweep.

Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../../ticket-47-e2e.md)).
