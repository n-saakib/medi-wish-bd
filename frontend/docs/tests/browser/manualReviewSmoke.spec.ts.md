# `tests/browser/manualReviewSmoke.spec.ts`

Source: [`../../../tests/browser/manualReviewSmoke.spec.ts`](../../../tests/browser/manualReviewSmoke.spec.ts)

Ticket 37 T7 smoke **E2E-37-20**, part of the post-merge sanity set: an API account Order of a flagged Product for a fresh Customer; a Moderator signs in, opens **Orders** → **Review** (its caption), shows the row on the page `findInQueue` reports, opens it ("Review pending"), approves and reloads ("Approved", still Placed). The Order is absent from the Review queue through the API and from the shown Review page; one review row at revision 1. The body's duration is recorded as a test annotation, not asserted.

Tags: `@t37`, `@t37-T7`, `@smoke`. Written test-first on 2026-12-09: fails at its first positive control, the missing **Review** tab.
