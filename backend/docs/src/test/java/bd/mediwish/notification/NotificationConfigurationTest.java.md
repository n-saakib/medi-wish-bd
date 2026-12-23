# `NotificationConfigurationTest.java`

Source: [`src/test/java/bd/mediwish/notification/NotificationConfigurationTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/NotificationConfigurationTest.java)

Ticket 26 U-N14 for [`NotificationConfiguration`](../../../../../main/java/bd/mediwish/notification/NotificationConfiguration.java.md), the sole owner of the start-check messages: a table of broken settings, each refused with its rule's exact message (provider, profile, capture directory including one without write permission, positive values, lease); the capture provider runs under `local` or `test` only; the rules apply in that order; the `StartCheck` phase is below `START_STOP_LIFECYCLE_PHASE` and `start()` validates; the gateway bean builds for any directory. The unwritable case removes the write permission of a real temporary directory (an ACL deny entry on Windows, mode `r-xr-xr-x` elsewhere) and restores it. 5 tests.
