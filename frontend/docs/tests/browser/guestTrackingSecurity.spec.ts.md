# `tests/browser/guestTrackingSecurity.spec.ts`

Source: [`../../../tests/browser/guestTrackingSecurity.spec.ts`](../../../tests/browser/guestTrackingSecurity.spec.ts)

Ticket 30 security cases:

- **E2E-30-11:** crossed, wrong, unknown and account-Order pairs get one identical `401 AUTHENTICATION_FAILED` (`expectSameRefusal`) and the same page alert; the Tracking Number is kept, the password cleared.
- **E2E-30-12:** after `lookupAttemptLimit` (5) attempts per Tracking Number and client, the next is `429 TOO_MANY_ATTEMPTS` with the generic message, for known and unknown Tracking Numbers alike, and the page shows the limit alert.
- **E2E-30-13:** no contact lookup route, no account (`userCount` unchanged), no session cookie, and a later account with the same mobile sees no guest Order in **My orders** (empty with the guest prompt on both visits; `/track` shows "Ordered while signed in?"); `GET current?mobile=` with another Order's access held reads that Order, never the guest Order.
- **E2E-30-14:** one Order's access never opens another; a query (`200` with the current Order) or a crossed lookup never reaches another Order and keeps the current one; a second tab's lookup replaces the one slot per browser.

Tags: `@t30`, `@t30-T6`, `@security`. Written test-first on 2026-12-08: fails until the Ticket 30 feature exists. Coverage and steps: [ticket-30-e2e.md](../../ticket-30-e2e.md).
