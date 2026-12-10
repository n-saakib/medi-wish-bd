# `tests/browser/dispatchRegression.spec.ts`

Source: [`../../../tests/browser/dispatchRegression.spec.ts`](../../../tests/browser/dispatchRegression.spec.ts)

Ticket 40 T6 regression, security and recovery specs ([`ticket-40-e2e.md`](../../ticket-40-e2e.md)):

- **E2E-40-11** (`@regression`): the Moderator changes the delivery person while D1's page is open; D1's press answers `404`, "This order is no longer assigned to you." and the card goes; D2 picks up; History shows the change; two assignment rows.
- **E2E-40-12** (`@security @cross-08-40 @cross-03-40`): the Super Admin demotes the assignee; its press goes to sign-in with no pickup; signed in again as a Customer it is sent from `/delivery` to `/account`; the Moderator sees the Order Ready with the ineligible warning and reassigns.
- **E2E-40-13** (`@recovery @cross-37-40`): a held pickup disables the control and a double press gives one pickup outcome (a `401` resend is not counted twice); a lost answer resolves without a second POST; a rejection while the page is open removes the card after reload; a stale Change answers `409` and shows the winner.
- **E2E-40-14** (`@security`): markup in an address renders as text; recipients, mobiles, addresses, Tracking Numbers and the guest password stay out of URLs, titles, storage and console (the mobile only in its `tel:` link); delivery answers hold no customer identity; the API log after the offset has the pickup status line and none of the values.
- **E2E-40-15** (`@regression @cross-37-40`): after a contents revision the stale pickup is one `409` with the changed message, focus on My deliveries, the not-ready card and nothing written; the Order is back in Review with the old approval kept; after re-approval the pickup dispatches revision 2.

Tags: `@t40`, `@t40-T6`. Written test-first on 2026-12-09.

Ticket 41 (2026-12-10): specs that need the Ready list select **Ready to pick up** after opening `/delivery`, which now defaults to **To deliver**.
