# `tests/browser/notificationFailuresRegression.spec.ts`

Source: [`../../../tests/browser/notificationFailuresRegression.spec.ts`](../../../tests/browser/notificationFailuresRegression.spec.ts)

E2E-52-11–14: no replay control and no payload (R1), private data out of URLs, titles, storage, console, the alert and section markup (passwords and the Customer email; Tracking Numbers in the API log only), recipient emails out of the DOM and answers (the delivery mobile is allowed), freshness across a token refresh and a version change with a second, distinct Moderator checking the tab on every page, and a Moderator demoted with the page open. Written test-first on 2026-12-10 (Ticket 52). Tags: `@t52` plus `@t52-T5` to `@t52-T8`.

Browser-run fixes (2026-12-10): the password regeneration uses guest credential version 1 (not the Order version), and the refresh/confirm sequence of E2E-52-13 is counted from the command, not from page start-up.

Amended after Ticket 41 (2026-12-10): E2E-52-11 (now also `@cross-41-52`) adds a Failed delivery Order with a failed `ORDER_DELIVERY_FAILED` notice and scopes the replay-named button and link check to the alert and the **Customer messages** section; positive control: **Arrange retry** is visible in that Order's Dispatch card.
