# `ReportExportIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportExportIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportExportIT.java)

Tickets 50 and 51 report cost, parameter shape, privacy and recovery (tags `integration`, `contract`), for the summary and the CSV export. Who may call the two routes is `RouteAccessIT`; the other refused parameter shapes are `ReportPeriodTest` and `ReportControllerTest`; hostile cells are `ReportCsvTest`. The figures are [`ReportIT.java.md`](ReportIT.java.md).

| Method | What it proves |
| --- | --- |
| `theCostDoesNotGrowWithOrdersOrDays` | the summary and the file cost authentication plus one statement for 0, 1 and 50 Orders, `LAST_30_DAYS` and 366 days; no table changes; bodies under 1 KB (tag `performance`, runs first). The one-statement count is the only guard that one read sees one committed state |
| `theParameterShapeIsClosed` | today and 366 days accepted with exact boundary days; other shapes are 400 JSON on both routes even with `Accept: text/csv`, without a file or an echo; 401 and 403 are JSON too (tag `security`) |
| `theFileAndTheLogsHoldNoIdentifiers` | the body and the file hold no identifier, contact or Product of guest, account and closed-account Orders; the body has scalars only; the logs hold no figure, token or CSV text (tag `security`) |
| `aConnectionLostDuringTheExportIsBoundedAndTheRetrySucceeds` | a connection lost during the aggregate is a bounded JSON 500 with no file, and the retry is the file (tag `recovery`) |
