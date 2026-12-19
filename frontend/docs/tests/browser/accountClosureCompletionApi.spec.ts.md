# `browser/accountClosureCompletionApi.spec.ts`

Source: [`../../../tests/browser/accountClosureCompletionApi.spec.ts`](../../../tests/browser/accountClosureCompletionApi.spec.ts)

**API-47-01 to API-47-03** (`@t47`, `@t47-T5`, Chrome only), the completed closure through the real routes. Readers after completion are keyed by the User id read before the request (the username becomes `closed:<hex of the id>`).

- **API-47-01 shapes** (`@cross-46-47`): a waiting account (`finishingFixture`) keeps the Ticket 46 answers (E2 `ACTIVE`, E1 `CLOSURE_REQUESTED` whose `requestedAt` equals the stored time, E2 identical twice, no `closed_at`, profile kept); an account with nothing open (`historyFixture` with one `settled` Order) gets `200 {"state":"CLOSED","requestedAt","openItems":0}` with exactly the three keys, `no-store`, a request id and no cookie, `requestedAt` equal to the stored `closed_at` at microsecond precision, every C4 removal done, no live session (each ended as `account-closed`), one `ACCOUNT_CLOSED` audit row and no outbox row; the old token then gets the bounded `401 AUTHENTICATION_REQUIRED` on progress and request, no cookie, nothing changed.
- **API-47-02 revoked credentials** (`@security`, `@cross-03-47`): K closes with nothing open; S1's old token is refused on progress, S1's and S2's token and refresh are refused while the token is inside its lifetime (`expectRevoked`: revocation, not expiry); sign-in by username, mobile and email with the old password answers the same `401 AUTHENTICATION_FAILED` envelope and message as an unknown user and sets no cookie and opens no session; the control account K2 still reads `200 ACTIVE` and signs in.
- **API-47-03 waiting → completed** (`@regression`, `@t47-sweep`, skipped without `MEDI_WISH_TEST_CLOSURE_SWEEP`): with `finishingFixture`, staff approve and record `refundable` first (the count falls to 1), K requests closure (`CLOSURE_REQUESTED`, one open item), the retained evidence is read (no deliveries, `uncollected` skipped), M records the collection on `uncollected`, `expect.poll` reaches `CLOSED`, every C4 removal is done, the `settled` Order's evidence equals the earlier read (non-empty), and M's staff detail answers `200` for both retained Orders. Only `settled` is compared, because the notification worker also touches the Orders resolved a moment earlier.

No password, Tracking Number, mobile, email or id is written to a title or message.

Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../../ticket-47-e2e.md)).
