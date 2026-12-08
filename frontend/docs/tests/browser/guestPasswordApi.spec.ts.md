# `tests/browser/guestPasswordApi.spec.ts`

Source: [`../../../tests/browser/guestPasswordApi.spec.ts`](../../../tests/browser/guestPasswordApi.spec.ts)

Ticket 45 API specs (tags `@t45`, `@t45-T5`, `@t45-T6`) over `ApiSession`s against the real jar and PostgreSQL: **E2E-45-03** exact answer keys, a once-only password and a credential-free projection; **E2E-45-05** a replay after a lost response answers without a password, reused ids conflict and a new command rotates again; **E2E-45-11** anonymous, Customer and Delivery Person are refused, other methods stay denied and nothing changes; **E2E-45-13** a stale version is `409 STALE_UPDATE`, writes nothing, and a second attempt succeeds; **E2E-45-14** every malformed command is a bounded `400` that echoes nothing, and the bounds hold. One Order per step that changes a verifier. 5 tests.

Written test-first on 2026-12-08; contract, cases and commands: [ticket-45-e2e.md](../../ticket-45-e2e.md). No password, note, mobile or Tracking Number is written to a title or message.
