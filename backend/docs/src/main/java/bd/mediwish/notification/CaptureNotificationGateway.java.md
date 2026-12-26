# `CaptureNotificationGateway.java`

Source: [`src/main/java/bd/mediwish/notification/CaptureNotificationGateway.java`](../../../../../../../src/main/java/bd/mediwish/notification/CaptureNotificationGateway.java)

The `capture` provider of local, test and hosted testing starts, implementing both ports. Each send writes one UTF-8 JSON file `<CHANNEL>-<dedupeKey>-<uuid>.json` with exactly `channel`, `dedupeKey`, `recipient`, `subject` (email only) and `text`, writing `<name>.tmp` first and renaming it atomically, so a reader listing `*.json` never sees a partial file. A resend writes a new file. Any write failure deletes the temporary file and answers `Unavailable`. The constructor does no IO and never creates the directory. `toString` is `CaptureNotificationGateway[]`. Unit test: [`CaptureNotificationGatewayTest`](../../../../../test/java/bd/mediwish/notification/CaptureNotificationGatewayTest.java.md).
