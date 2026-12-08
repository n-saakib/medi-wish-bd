# `ControlledSslCommerz.java`

Source: [`src/test/java/bd/mediwish/catalog/ControlledSslCommerz.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ControlledSslCommerz.java)

Ticket 27 controlled SSLCommerz stub (E2E plan section 5). A JDK `HttpServer` on `127.0.0.1` with a virtual-thread executor serves the session endpoint `/gwprocess/v4/api.php` and a test gateway page `GET /gateway/<sessionKey>` titled "Test payment gateway" that shows the amount and currency. The real `SslCommerzGateway` is pointed at it through `PaymentTestApi`.

- **Script:** `script(Step...)` queues steps, one per call; an empty queue answers `SESSION`. Steps: `SESSION` (a gateway URL on the stub origin), `FOREIGN_URL` (a URL on `FOREIGN_ORIGIN`), `FAILED`, `MALFORMED` (200 non-JSON), `MALFORMED_NO_URL`, `ERROR_5XX` (503), `ERROR_429`, `ERROR_400_JSON`, `HOLD` (blocks until `release()` or the hold bound, then answers `SESSION`), `RESET_AFTER_RECEIPT` (records, then drops the connection before any header) and `runAfterReceipt(Runnable)` (records, runs the callback, then answers `SESSION`; used to cut a process's database link after the gateway received the call).
- **Recorder:** every call is recorded before its step runs as a `Call(form, credentialMatches, sessionKey)`; the store password is checked and removed from the recorded form, so no test can print it. `calls(references, recipient)` filters by `tran_id` or `cus_name`.
- **Latches:** `awaitHeld(n, timeout)` and `awaitCompleted(n, timeout)` replace sleeps; `reset()` clears the script, calls and holds between tests and bumps a generation, so an exchange of an earlier test that finishes late is not counted by `awaitCompleted`.
- **Synthetic values:** `storeId()` and `storePassword()` are random per instance; `decode` parses a form body.
