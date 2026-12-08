# `tests/browser/guestPasswordSmoke.spec.ts`

Source: [`../../../tests/browser/guestPasswordSmoke.spec.ts`](../../../tests/browser/guestPasswordSmoke.spec.ts)

Ticket 45 smoke **E2E-45-20** (`@smoke`), part of the post-merge sanity set on Chrome and Edge: a Moderator signs in, regenerates a guest Order's password with **Verified**, sees it once and presses **Done**; `/track` in a fresh guest context refuses the old password and opens the Order with the new one; an anonymous command answers `401` and a blank-note command `400`, neither writing an audit row. The duration is recorded as an annotation, not asserted.

Written test-first on 2026-12-08; contract, cases and commands: [ticket-45-e2e.md](../../ticket-45-e2e.md). No password, note, mobile or Tracking Number is written to a title or message.
