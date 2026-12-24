# `tests/browser/cancellation.spec.ts`

Source: [`../../../tests/browser/cancellation.spec.ts`](../../../tests/browser/cancellation.spec.ts)

## Purpose

Ticket 38's Order cancellation (Customer, guest, staff and the cutoff setting) against the real jar, PostgreSQL and the built Next server. Only E2E-38-05 is tagged `@chrome-only`.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-38-01, `@smoke` | both | A Customer checks out, cancels once from My orders (Keep order sends nothing) and it stays Cancelled; staff see "Cancelled by the customer"; another Customer's cancel is 404; the default cutoff; money unchanged. |
| E2E-38-02 | both | A guest sees Confirmed with no staff name, cancels, and is sent to support for a Ready Order, which stays with its delivery person. |
| E2E-38-03 | both | An Admin changes the cutoff; open Orders follow at once and are not changed; the change history and audit. |
| E2E-38-04 | both | Staff cancel Ready Orders with a markup reason only staff can read; an empty reason is refused; a cancelled flagged Order loses its Pending review chip; SQL, privacy, `no-store` and API log checks. |
| E2E-38-05 | Chrome | A Customer cancels on a page opened before the Order passed the cutoff: 409, reload, support line and notice. |
| E2E-38-21 | both | Customer, guest and staff cancel and the cutoff card by keyboard, layout at 375 and 1280 px. |

## Data and limits

- Staff queues are global, so Orders are named by Tracking Number.
- The cutoff is global: every change runs inside `withCutoff` ([`cancellationSupport.ts`](cancellationSupport.ts.md)).
- No bare reload or `goto`. No Tracking Number, id, password, recipient or reason is written to a title or message.
