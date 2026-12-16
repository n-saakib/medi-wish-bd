# `MovableReportCalendar.java`

Source: [`src/test/java/bd/mediwish/catalog/MovableReportCalendar.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MovableReportCalendar.java)

Ticket 50 test-only report date source (D17): an explicit launch source beside `MovableDiscountCalendar`, never component-scanned. Its `@Primary` bean extends `ReportCalendar`; `set(date)` pins today's Asia/Dhaka date and `set(null)` returns to the real date. The authentication `Clock` is not replaced. A restart recreates the bean, so `ReportTestApi.restart` sets the date again.
