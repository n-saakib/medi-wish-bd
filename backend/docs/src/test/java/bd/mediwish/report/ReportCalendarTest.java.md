# `ReportCalendarTest.java`

Source: [`src/test/java/bd/mediwish/report/ReportCalendarTest.java`](../../../../../../../src/test/java/bd/mediwish/report/ReportCalendarTest.java)

Ticket 50 U-B1, written test-first: `today()` is the Asia/Dhaka date of the injected clock at both sides of 18:00 UTC, whatever the clock zone or JVM zone. Ticket 51 U-B6: `now()` returns the injected clock's instant.
