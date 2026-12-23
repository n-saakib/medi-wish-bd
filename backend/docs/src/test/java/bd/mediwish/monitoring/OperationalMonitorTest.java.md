# `OperationalMonitorTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/OperationalMonitorTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/OperationalMonitorTest.java)

`OperationalMonitor` over mocked `NotificationSignals`, a real meter registry and a scripted email transport (Ticket 53 U-53-05 to U-53-07). A pass publishes a snapshot at a microsecond instant; each alert is emailed and logged once firing and once resolved, unrouted without recipients. Only new server errors outside `/actuator` count. A failing signal read fires `DATABASE_UNAVAILABLE`, keeps the backlog alerts (an empty backlog when none was ever read) and logs only the exception class. A thrown, unavailable or unknown send does not stop the pass and is retried once with the same key. Log lines have fixed forms with no recipient; `poll()` respects the enabled switch; the two gauges are untagged; a snapshot read during a pass returns the previous one.
