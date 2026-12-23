# `CaptureNotificationGatewayTest.java`

Source: [`src/test/java/bd/mediwish/notification/CaptureNotificationGatewayTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/CaptureNotificationGatewayTest.java)

Ticket 26 U-N13 for [`CaptureNotificationGateway`](../../../../../main/java/bd/mediwish/notification/CaptureNotificationGateway.java.md) in a JUnit temporary directory: an SMS and an email, each sent twice, write one complete `<CHANNEL>-<key>-<uuid>.json` per send with exactly the keys and values of its channel (email adds `subject`) and leave no `.tmp` file; a capture path that is a regular file answers `Unavailable` and leaves nothing; `toString` of the gateway and both messages leaves out recipients and text. 3 tests.
