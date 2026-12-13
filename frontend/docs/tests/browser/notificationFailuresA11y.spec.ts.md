# `tests/browser/notificationFailuresA11y.spec.ts`

Source: [`../../../tests/browser/notificationFailuresA11y.spec.ts`](../../../tests/browser/notificationFailuresA11y.spec.ts)

E2E-52-21: on Order F5 (`ORDER_PLACED` SMS and EMAIL, the email-only `ORDER_CONFIRMED` retrying, `ORDER_OUT_FOR_DELIVERY` SMS and EMAIL): keyboard-only path, named polite alert, disabled button while saving, focus on the summary, 44 px targets, amber focus ring, no overflow at 375 and 1280 px, and the fixed past time shown as the next Dhaka day. Written test-first on 2026-12-10 (Ticket 52). Tags: `@t52` plus `@t52-T5` to `@t52-T8`.

Browser-run fix (2026-12-10): the stubbed empty Failed messages answer carries `X-Request-ID` and the CORS headers a real answer has.

Amended after Ticket 41 (2026-12-10): tagged `@cross-41-52`; adds Order R (one failed attempt and a retry, nine messages, its own delivery person) with its `ORDER_DELIVERY_FAILED` SMS refused: nine rows including "Delivery failed", no overflow at 375 and 1280 px.
