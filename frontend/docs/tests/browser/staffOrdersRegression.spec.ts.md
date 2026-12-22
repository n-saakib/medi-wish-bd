# `tests/browser/staffOrdersRegression.spec.ts`

Source: [`../../../tests/browser/staffOrdersRegression.spec.ts`](../../../tests/browser/staffOrdersRegression.spec.ts)

Ticket 34 T6 regression, security and recovery specs against the real jar, PostgreSQL and the built Next server.

- **E2E-34-10** (`@regression`, `@security`, `@cross-08-34`, `@cross-12-34`, `@cross-13-34`): R1 — a Moderator sees only the Order's delivery snapshot (no unused saved address or profile value in any recorded answer, page text or URL, and no full-profile key in any staff Order answer; the sign-in and `/api/user/me` answers carry the Moderator's own profile keys and are left out of the key check); the admin user pages show the access-denied state and `/staff/discounts` the permission alert; user search, full profile, pricing, a Discount and a role change answer `403`; price, Discounts, roles and the profile-access audit are unchanged.
- **E2E-34-11** (`@security`, `@cross-03-34`, `@cross-08-34`): signed-out pages go to sign-in and the routes answer `401`; a Customer and a DeliveryPerson are sent to `/account` and refused with `403`; a Moderator demoted with the Order open gets `401` on confirm and is sent to sign-in with the expiry status; re-promoted, a password sign-in confirms once.
- **E2E-34-12** (`@security`): a confirmed Order offers no Confirm and a repeat answers `409`; an Order of a closing account confirms; an unknown and a malformed id show the not-found view before and after a reload.
- **E2E-34-13** (`@recovery`, `@cross-26-34`): a double click sends one confirm; a lost answer reloads and shows "Your confirmation went through."; detail reads are counted by answer, leaving out a `401` the session client refreshes and resends; a failed send offers **Try again**, which confirms once.
- **E2E-34-14** (`@security`): Tracking Numbers, recipients, contacts and passwords stay out of URLs, titles, storage, console and the API log slice (positive control: the sign-out's correlated status line); the staff pages are `no-store`.
- **E2E-34-15** (`@outage`, `@recovery`): failed queue and detail loads offer **Try again**; reloads show new and confirmed Orders; after the Admin confirms A, the queue is walked back to the page A was shown on and A is gone from it.
- **E2E-34-16** (`@recovery`, `@cross-25-34`): a lost placement answer, a staff confirmation, then the placement replay answers `200` with the same Order and its stored status `CONFIRMED` (Ticket 38 D18) and it stays Confirmed with no new event.
- **E2E-34-22** (`@regression`, `@cross-30-34`): a guest Order confirmed by a Moderator is tracked at `/track`; the answer and the chip show Confirmed and no staff username appears.

Tags: `@t34`, `@t34-T6` plus the tags above. Written test-first on 2026-12-08: each test fails at its first positive control.

Ticket 52 (2026-12-10): E2E-34-14 also allows the customer-messages read path (`/api/staff/orders/{orderId}/customer-messages`) as an Order id segment.

Fix (2026-12-22): E2E-34-14 waits for the queue page's first read before it reloads. Reloading straight after `goto` could cut the session refresh that read starts (the test token lasts 10 s): the rotated refresh token was lost, the Moderator saw "Your session has expired" and the queue read never came, so the 30 s wait in `staffOrdersSupport.ts` (`queueResponseWhere`) timed out. It failed once in three repeats before the change (also seen once on 2026-12-21) and 0 in 12 after.
