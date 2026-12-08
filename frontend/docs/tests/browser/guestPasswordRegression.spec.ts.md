# `tests/browser/guestPasswordRegression.spec.ts`

Source: [`../../../tests/browser/guestPasswordRegression.spec.ts`](../../../tests/browser/guestPasswordRegression.spec.ts)

Ticket 45 regression specs (`@t45-T6`): **E2E-45-10** the password is shown once and reaches no URL, storage, title, console or later answer through any exit; **E2E-45-11** Customers and Delivery Persons see no section and a demoted Moderator's command answers `401` and signs the page out; **E2E-45-12** (R1) an account Order is not found and no regeneration touches an account, a sibling Order or the log; **E2E-45-13** a stale version closes the dialog, reloads and warns, and a deliberate retry succeeds; **E2E-45-14** an empty, blank or oversized form shows linked inline errors and sends nothing, and Escape and Cancel close silently; **E2E-45-15** an in-flight dialog cannot close or resubmit, a failed send keeps the command id and a reload starts a new one. 6 tests.

Written test-first on 2026-12-08; contract, cases and commands: [ticket-45-e2e.md](../../ticket-45-e2e.md). No password, note, mobile or Tracking Number is written to a title or message.
