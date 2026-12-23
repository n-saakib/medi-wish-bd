# `ReportIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportIT.java)

Tickets 50 and 51 report figures on one application and schema (tags `integration`, `contract`), as the JSON summary and as the CSV file. "Both routes" means `ReportTestApi.expectExport`: the file equals the JSON of the same query and the SQL oracle. Every test has its own weeks; the calendar is pinned to 2030-01-01 unless a test sets another day.

| Method | What it proves |
| --- | --- |
| `anEmptyWeekHasTheExactShape` | zeros as JSON and as the exact file bytes (BOM, header, one row), `no-store`, database `asOf`, file name, both roles |
| `presetsMatchTheExplicitDates` | the three presets equal their explicit Dhaka dates, edges included; the file names the preset and the resolved dates |
| `oneAccountOrderMovesTheFiguresOnItsEventDays` | placement, collection and Refund days; repeated commands 409 and counted once; late processing and a moved Delivered time move nothing; a negative net written raw; Admin equals Moderator (tag `regression`) |
| `aRevisionKeepsTheOriginalValueOnTheFirstDay` | the placement value stays; the lower total is what is collected |
| `unpaidOrdersAreCountedAsPlacedOnly` | Delivered-not-collected, Out, Failed, Returned, cancelled and rejected Orders are placed with nothing collected |
| `requestsThatAreNotRecordedAreNotMoney` | pending, approved, rejected and withdrawn requests are not money; a recorded Refund counts on its recorded date |
| `aCorrectedCollectionIsCountedOnTheCorrectedDay` | wrong, voided and re-recorded collection in each committed state on both routes; the voided row stays; `dataAsOf` is not before the change |
| `shortAndOverCollectionsCountTheAmountsActuallyCollected` | a short payment counts what was collected; an excess is money until refunded |
| `theJvmZoneChangesNothing` | placement, collection, Refund-date and UTC-midnight edges are Dhaka midnights, in UTC and in UTC+14 after a restart, with the same presets (tag `recovery`) |

Cost, parameter shape, privacy and recovery are [`ReportExportIT.java.md`](ReportExportIT.java.md).
