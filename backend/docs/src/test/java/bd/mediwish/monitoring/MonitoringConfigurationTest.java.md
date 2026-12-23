# `MonitoringConfigurationTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/MonitoringConfigurationTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/MonitoringConfigurationTest.java)

`MonitoringConfiguration` start rules (Ticket 53 U-53-04), each refusal a constant message that echoes no configured value: positive durations, well-formed recipients, a server-error threshold of at least one, and a worker stall limit longer than two leases plus the poll interval (skipped when lease or poll is missing or not positive). `StartCheck` runs one phase before the web server and refuses an invalid start.
