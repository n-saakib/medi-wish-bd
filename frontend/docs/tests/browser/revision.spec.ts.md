# `tests/browser/revision.spec.ts`

Source: [`../../../tests/browser/revision.spec.ts`](../../../tests/browser/revision.spec.ts)

## Purpose

Ticket 39's support-agreed reductions of an Order against the real jar, PostgreSQL and the built Next server.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-39-01, `@smoke` | both | K checks out in the browser; M reduces a pack with a markup note; staff and K see the same new total after a reload; snapshot and money unchanged; the note stays with staff (answers, URLs, titles, storage, console, log). |
| E2E-39-02 | both | M removes a line of a Ready guest Order; D1's old pickup card is refused; D1, the guest (same password) and the staff guest list agree; the same privacy checks for the guest. |
| E2E-39-03 | Chrome | Lowering a flagged Product sends a Ready Order back to review; D1 cannot pick up until approval; a pack-only change keeps the approval. |
| E2E-39-05 | Chrome | Another revision, or a pickup, comes first: the save is 409, the page reloads and a new save works. |
| E2E-39-21 | both | Revision by keyboard: trapped dialog, linked errors, tabs by arrow keys, targets, focus ring, layout at 375 and 1280 px. |
| E2E-39-13 | both | A held save sends once; a lost answer shows the revision and "Your revision went through." Goes when Ticket 70's N-39-01 test is on `dev`. |

## Data and limits

- Staff queues are global, so Orders are named by Tracking Number.
- Every log scan starts from an offset taken at the start of its case.
- No Tracking Number, id, password, recipient, product or note is written to a title or message.

Helper: [`revisionSupport.ts`](revisionSupport.ts.md).
