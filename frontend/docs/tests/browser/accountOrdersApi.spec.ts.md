# `tests/browser/accountOrdersApi.spec.ts`

Source: [`../../../tests/browser/accountOrdersApi.spec.ts`](../../../tests/browser/accountOrdersApi.spec.ts)

Ticket 33 T5 API contract **E2E-33-04**, called directly against the test API for a Customer with three Orders: the list with `page` absent and `page=0` are the same exact page (`expectHistoryResponse`), newest first, with no delivery or line data; each detail passes `expectDetailResponse` against `storedOrders`. `?page=1` answers `200` with `items: []` and `totalItems: 3`; `?page=abc` and `?size=50` answer `400 INVALID_REQUEST` with the fixed bounded message. An upper-case real id and a random UUID answer identical `404`s (`expectSameNotFound`), while the real id still reads. A batch of list and detail reads on an `ApiSession`, taken right after `refresh()`, changes no table except `user_sessions`, `user_session_refresh_tokens` and `outbox_events` (`tableFingerprints`), and the Orders' `orderSnapshot` is unchanged.

Tags: `@t33`, `@t33-T5`, `@security`. Written test-first on 2026-12-07: fails at the first list read until T4 wires the routes.
