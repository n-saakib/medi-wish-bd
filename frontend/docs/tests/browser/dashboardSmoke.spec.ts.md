# `tests/browser/dashboardSmoke.spec.ts`

Source: [`tests/browser/dashboardSmoke.spec.ts`](../../../tests/browser/dashboardSmoke.spec.ts)

## Purpose

Ticket 48 E2E-48-20 ([`ticket-48-e2e.md`](../../ticket-48-e2e.md)). Helpers: [`dashboardSupport.ts`](dashboardSupport.ts.md). Tags: `@t48 @t48-T7 @smoke`.

A new Order is seen on the Dashboard as Placed +1, found under the Placed tab, seen again after a reload; a Customer's read is `403`. The duration is attached.

After the tile click the Placed tab is pressed and the address is set before the queue's first page arrives, and the pager (the "Showing …" range) mounts only with the loaded page. `queueUi.showRow` is for a loaded queue (with no pager it would find no Next button and report the Order missing), so the step waits for the range before calling it. Without that wait the step failed deterministically on Chrome (2026-12-19).

Written test-first on 2026-12-19.
