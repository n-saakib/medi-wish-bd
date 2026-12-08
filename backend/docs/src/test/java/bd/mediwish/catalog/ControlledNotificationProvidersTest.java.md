# `ControlledNotificationProvidersTest.java`

Source: [`src/test/java/bd/mediwish/catalog/ControlledNotificationProvidersTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ControlledNotificationProvidersTest.java)

Unit test of the Ticket 26 [`ControlledNotificationProviders`](ControlledNotificationProviders.java.md), calling its gateway beans directly with synthetic `OutgoingSms`/`OutgoingEmail` records; it resets the static state before and after each test. 5 tests:

- each channel consumes its own script in order, then accepts; a throwing call is still recorded;
- the recorder keeps every call with the capture-file keys until `reset()`, which also clears scripts;
- a `HOLD` signals, waits until released, and later holds pass once released;
- a `holdThen(REJECT)` step waits until released and then answers `Rejected`;
- a `runAfterReceipt` step records the call before running its callback, then accepts.
