# `tests/browser/reportsRegression.spec.ts`

Source: [`tests/browser/reportsRegression.spec.ts`](../../../tests/browser/reportsRegression.spec.ts)

Ticket 50 E2E-50-10 to 16 ([`ticket-50-e2e.md`](../../ticket-50-e2e.md)). Helpers: [`reportsSupport.ts`](reportsSupport.ts.md). Tags: `@t50 @t50-T6`, plus `@regression`, `@recovery`, `@concurrency`, `@security`, `@compat` and `@cross-NN-50` per case.

Unpaid and approved-only money adds nothing; the 240 s schedule and hidden tabs; failure alerts; overlapping reads; redirects, demotion and a defensive `403`; no figures or customer data in URL, storage, console or API log; Dhaka dates under other browser time zones (four tests). With the clock paused, E2E-50-11 runs it 100 ms after the tab is shown so the 0 ms return read fires; the no-request-while-hidden check comes first.
