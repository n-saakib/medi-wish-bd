# S3ObjectStorageTest.java

Source: [`src/test/java/bd/mediwish/storage/S3ObjectStorageTest.java`](../../../../../../../src/test/java/bd/mediwish/storage/S3ObjectStorageTest.java)

Ticket 79 (surefire): [`S3ObjectStorage`](../../../../../main/java/bd/mediwish/storage/S3ObjectStorage.java.md) with the real SDK client against [`FakeAws`](../testsupport/FakeAws.java.md) on loopback; no database.

- A 1-byte and a 3 MiB object are written create-only, at `/<bucket>/<namespace>/<key>`, read back intact and replayed as `ALREADY_PRESENT`.
- A taken key with other bytes conflicts and keeps its bytes; a 412 whose object is gone and a 409 are unavailable.
- Only a missing key is empty: a missing bucket and 403 are unavailable. Delete succeeds twice. An invalid key makes no request.
- One 503 is repeated once; 503 always fails after exactly two requests. Stalls with no answer, halfway through a body and on a dripping body (only the limit on the whole call ends that one) end within 5 seconds. A write stored but unanswered is recognised by the retry.
- A thread interrupted while it waits for another thread's credential fetch gets `StorageUnavailableException` (the SDK throws `IllegalStateException` there), and so does the thread whose fetch stalls.
- Every `StorageUnavailableException` has no cause and no message.
