# `ReportControllerTest.java`

Source: [`src/test/java/bd/mediwish/report/ReportControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/report/ReportControllerTest.java)

Ticket 50 U-B4 and Ticket 51 U-B5 over a mocked service that parses with the real `ReportPeriod`: exact key order, money strings and `asOf` forms, headers and the whole query passed to the service; a missing, repeated or unknown parameter, a future end and an export with `columns` are `400 INVALID_REQUEST` with no file, no summary read and no generation time; the export returns the summary's figures with `generatedAt` from `ReportCalendar.now()` and `dataAsOf` from the summary, with the file headers; a summary the writer refuses leaves the response untouched. 4 tests.
