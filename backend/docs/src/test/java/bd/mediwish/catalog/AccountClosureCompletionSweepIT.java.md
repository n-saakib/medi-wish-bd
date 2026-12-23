# `AccountClosureCompletionSweepIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureCompletionSweepIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureCompletionSweepIT.java)

The scheduled trigger of `ClosureSweep` (`app.closure.sweep-enabled`, `app.closure.sweep-interval`) and what a restart keeps (Ticket 46 IT-46-03 h, Ticket 47 IT-47-05 rows i1, i2 and j; tags `integration`, `recovery`; cross tags 35, 36). The class owns its schema and application, because `TestApplication.restart(Map)` keeps changed properties for good; every other class has the sweep off. Each test restarts through `AccountClosureTestApi.restart` and ends with a restart that sets `app.closure.sweep-enabled=false` in a `finally`. The bean is never held across a restart; scheduled passes are awaited with `awaitClosed` (15 s).

| Test | What it proves |
| --- | --- |
| `aRestartKeepsWaitingAccountsAndTheStartUpPassCompletesThem` | A waits with two open Orders, B has nothing open, C is closed. With the sweep off and a 0.2-second interval, three seconds after a restart A keeps state, time, sessions and restrictions (a refresh still works) and B is untouched; a pass that fails at commit on B completes a fresh account D only; a restart with the sweep on and a one-hour interval closes B once by the start-up pass, leaves C and D unchanged with one audit row each, and A still waits; a normal sign-in works afterwards |
| `theScheduleCompletesAnAccountResolvedAfterTheStart` | With a 0.2-second interval, an account whose only Order is cancelled after the start is completed by the schedule (the `@Scheduled` binding) |
