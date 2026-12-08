# `PaymentStartRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PaymentStartRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PaymentStartRecoveryIT.java)

Ticket 27 IT-27-02 (recovery; C18 to C20), 3 tests. A lost guest or account placement answer replays after a restart and then opens one attempt; a lost initiation answer replays the same gateway URL after a restart with the rows unchanged; a process whose database link is cut right after the gateway received the call (`runAfterReceipt` with a `DisconnectableTcpProxy`) answers `500`, and a fresh process then answers the same key `200 VERIFYING` and a new key `409 PAYMENT_IN_PROGRESS`, with one call and one `INITIATING` row without a URL.
