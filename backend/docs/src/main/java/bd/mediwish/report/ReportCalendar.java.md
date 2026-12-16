# `ReportCalendar.java`

Today's date in Asia/Dhaka from the injected `Clock`, whatever the JVM zone; it also holds the report time zone. Public and not final so integration tests can supply a pinned date (`MovableReportCalendar`) without moving the authentication clock.
