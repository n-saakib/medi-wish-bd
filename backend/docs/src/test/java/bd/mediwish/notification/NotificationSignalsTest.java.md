# `NotificationSignalsTest.java`

Source: [`src/test/java/bd/mediwish/notification/NotificationSignalsTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/NotificationSignalsTest.java)

Ticket 53 U-53-08 for `NotificationSignals`: the heartbeat starts empty with the creation instant, keeps the later pass and never moves backwards; the `mediwish.notifications.worker.heartbeat.age` gauge is untagged, seconds since the last pass, `NaN` when the worker never ran or is disabled; `mediwish.notifications.worker.failures` counts each step under its own `step` tag only. 4 tests.
