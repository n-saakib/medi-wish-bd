# `MostSoldConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldConcurrencyIT.java)

Ticket 49 the nightly run beside other work and a failed run (tags `integration`, `concurrency`). Methods run in order: the first needs a schema without a run, and the second reads that run as the old state.

| Method | What it proves |
| --- | --- |
| `twoSimultaneousCallsRunOnce` | two calls give one run; a held run row is skipped at once, writes nothing and logs no warning |
| `readsDuringARunSeeOneCommittedState` | while a run is uncommitted both reads show the old list, then the new one; an Order delivered meanwhile is counted once, by the next run |
| `aConnectionCutDuringARunChangesNothing` | a connection cut during a run changes nothing and logs one warning with a class name only; the retry counts the new sale once (tag `recovery`) |
| `aDeactivationDuringTheHoldLeavesTheReads` | a Product deactivated while a run is held is in neither the public nor the staff list once both commit, rank 11 fills its place and the stored row stays until the next run |
