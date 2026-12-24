# `ReportCalendarTest.java`

Source: [`src/test/java/bd/mediwish/report/ReportCalendarTest.java`](../../../../../../../src/test/java/bd/mediwish/report/ReportCalendarTest.java)

Ticket 50 U-B1 and Ticket 51 U-B6: `today()` is the Asia/Dhaka date of the injected clock at both sides of 18:00 UTC and over a new year and a leap day, whatever the clock zone or JVM zone, and `now()` is the clock's instant. 1 test.
