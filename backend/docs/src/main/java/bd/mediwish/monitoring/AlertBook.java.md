# `AlertBook.java`

Source: [`src/main/java/bd/mediwish/monitoring/AlertBook.java`](../../../../../../../src/main/java/bd/mediwish/monitoring/AlertBook.java)

In-memory episode book (not thread-safe; [`OperationalMonitor`](OperationalMonitor.java.md) serializes use). `apply(firing, now)` opens an episode for each new alert with one `FIRING` notice per recipient, each with a random dedupe key; a cleared alert queues one `RESOLVED` notice (value `n/a`) only for recipients whose firing email was accepted. It returns every notice not yet accepted, unsent `RESOLVED` notices before unsent `FIRING` notices (so after a flap the re-fired alert's email is sent last), so an unaccepted email is retried on the next check while the alert lasts; `accepted(notice)` marks one sent. A restart starts an empty book. Unit test: [`AlertBookTest`](../../../../../test/java/bd/mediwish/monitoring/AlertBookTest.java.md).
