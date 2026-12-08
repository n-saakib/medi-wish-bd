# `PaymentServiceTest.java`

Source: [`src/test/java/bd/mediwish/payment/PaymentServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/payment/PaymentServiceTest.java)

Ticket 27 U-B7: with a mocked repository, a fake gateway and a counting transaction manager (each transaction `READ_COMMITTED`). A new attempt is committed, opened with no transaction active, and recorded fenced; `UNKNOWN` answers `VERIFYING` and `NOT_OPENED` throws `PaymentUnavailableException`; `404`, conflict, in-progress (with a stale amount) and changed make no call and no row and log `NOT_FOUND`, `CONFLICT`, `IN_PROGRESS`, `CHANGED`; replays answer the stored attempt without a call and log `REPLAYED` (a `NOT_OPENED` key logs `UNAVAILABLE`); a taken reference takes another (and gives up after 5, logging `ERROR`); a record that updates 0 rows or throws fails the request with one `RECORD_FAILED` line. Log lines hold only the outcome class and duration.
