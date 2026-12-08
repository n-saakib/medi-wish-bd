# `tests/browser/guestPasswordPages.spec.ts`

Source: [`../../../tests/browser/guestPasswordPages.spec.ts`](../../../tests/browser/guestPasswordPages.spec.ts)

Ticket 45 page specs (`@t45-T5`): **E2E-45-01** Admin and Moderator regenerate from `/staff/orders/{id}`, the password is shown once, the detail reloads after **Done**, `/track` refuses the old password and accepts the new one; **E2E-45-02** an open tracking session is refused on its next read and the new password opens a new one; **E2E-45-04** **Not verified** shows the notice and no password and changes only the audit; **E2E-45-05** (browser half) a lost answer keeps the dialog and the command id, and the retry shows the replay message. 4 tests.

Written test-first on 2026-12-08; contract, cases and commands: [ticket-45-e2e.md](../../ticket-45-e2e.md). No password, note, mobile or Tracking Number is written to a title or message.
