# `ClosureSweepTest.java`

Source: [`src/test/java/bd/mediwish/closure/ClosureSweepTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/ClosureSweepTest.java)

Mockito tests of `ClosureSweep` (Ticket 47 U-B6). One pass pages through every waiting account by keyset, from the nil UUID, until a short page; the public constructor pages by 100. A failing account is logged only as `closure.sweep.failed error=<exception class>` and neither stops the pass nor the paging; waiting and skipped accounts are counted, not failures. `poll()` runs a pass only when the sweep is enabled and is scheduled by `app.closure.sweep-interval` with no initial delay.
