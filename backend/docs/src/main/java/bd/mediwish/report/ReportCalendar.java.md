# `ReportCalendar.java`

Source: [`src/main/java/bd/mediwish/report/ReportCalendar.java`](../../../../../../../src/main/java/bd/mediwish/report/ReportCalendar.java)

Today's date in Asia/Dhaka from the injected `Clock`, whatever the JVM zone; it also holds the report time zone. Public and not final so integration tests can supply a pinned date (`MovableReportCalendar`) without moving the authentication clock.

`now()` (Ticket 51) is the instant of the same `Clock`: the generation time of a report file. It is not pinned by the test calendar, so a file's `generatedAt` is the real request time.
