# `MostSoldIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldIT.java)

Ticket 49 Most Sold on one application and schema (tags `integration`, `contract`). Each test takes its own window (a business date `31 x slot` days before `D`), so no test reads another's Orders. Methods run in order.

| Method | What it proves |
| --- | --- |
| `aStoreNeverCalculatedAnswersEmptyLists` | before the first run both reads are empty and the dates null |
| `nonQualifyingOrdersLeaveAnEmptyRanking` | Placed, cancelled, rejected, Out, Failed, Returned and unpaid Orders count nothing; an Out, an Out-with-request and an unpaid Order count once delivered and collected |
| `seedMProducesTheHandComputedRanking` | the hand-computed ranking on both reads, guest and closing-account Orders, no customer, Order or money value in the public body or the logs, reads write no table, a rerun does not add up |
| `theEdgesOfThePlacedWindow` | the window is by placed time over 30 Dhaka days: both edges, a day later and a month later |
| `moneyEventsNeverChangeKeptUnits` | Refund requests and Refunds, a reduction, repeated commands and a corrected collection keep the units; a voided collection removes them |
| `thirteenProductsAreCutAtTen` | ten items, ties in Product id order, stable across a rerun |
| `theListedFilterAtReadTime` | deactivation and reactivation act on the read without a run; unpriced and inactive-Category Products |
| `beforeRunAtNothingAtRunAtARun` | nothing before `run-at`, once per business date, the same window later that day, a moved window next day, a later stored date skips (tag `recovery`) |
| `aRunCostsFourStatements` | run cost over 1 and 1,000 lines, read cost for 1 and 10 listed Products, bodies under 8 KB, no read runs the job (tag `performance`) |
| `thePollRunsOncePerBusinessDate` | report, work-queue, collection and Refund paths never run the job; the poll runs once per business date on the real clock; restarts (tag `recovery`) |
| `theReadsAnswerAtVolume` | over 20,000 seeded Orders (half of them open), under the real 3 s socket timeout, the dated report, the work-queue read and a Most Sold run succeed with totals computed from the seed; no time is asserted (tag `performance`) |
