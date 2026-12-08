# `PaymentServiceTest.java`

Source: [`src/test/java/bd/mediwish/payment/PaymentServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/payment/PaymentServiceTest.java)

Ticket 27 U-B7: with a mocked repository, a fake gateway and a counting transaction manager (each transaction `READ_COMMITTED`). A new attempt is committed, opened with no transaction active, and recorded fenced; `UNKNOWN` answers `VERIFYING` and `NOT_OPENED` throws `PaymentUnavailableException`; `404`, conflict, in-progress (with a stale amount) and changed make no call, no row and no log line; replays answer the stored attempt without a call; a taken reference takes another (and gives up after 5); a record that updates 0 rows or throws fails the request with one `RECORD_FAILED` line. Log lines hold only the outcome class and duration.
