# `ReportControllerTest.java`

Source: [`src/test/java/bd/mediwish/report/ReportControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/report/ReportControllerTest.java)

Ticket 50 U-B4, written test-first: exact key order, money strings and `asOf` forms, headers, the whole query passed to the service, and `400` for bad parameters before any summary is read. The controller is now built with a mocked `ReportCalendar` (a deliberate Ticket 50 test edit).

Ticket 51 U-B5: the export route returns the stubbed summary's figures with `generatedAt` from `ReportCalendar.now()` and `dataAsOf` from the summary, and the file headers (type by regex, attachment name, nosniff, `Content-Length` including the BOM, `no-store`, request id); `columns` is refused before the summary or the calendar is read; a summary the writer refuses, called directly on the controller, leaves the response untouched (no content type, disposition or bytes, not committed) and lets the `IllegalStateException` propagate.
