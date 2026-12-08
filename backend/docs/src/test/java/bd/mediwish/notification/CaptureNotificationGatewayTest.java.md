# `CaptureNotificationGatewayTest.java`

Source: [`src/test/java/bd/mediwish/notification/CaptureNotificationGatewayTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/CaptureNotificationGatewayTest.java)

Ticket 26 U-N13 for [`CaptureNotificationGateway`](../../../../../main/java/bd/mediwish/notification/CaptureNotificationGateway.java.md) in a JUnit temporary directory: each SMS send writes one `SMS-<key>-<uuid>.json` with exactly the four keys and a resend a second file; an email file adds `subject`; no `.tmp` file is left; a capture path that is a regular file (unwritable, portable on NTFS) answers `Unavailable` and leaves nothing; `toString` of the gateway and both messages leaves out recipients and text. 4 tests.
