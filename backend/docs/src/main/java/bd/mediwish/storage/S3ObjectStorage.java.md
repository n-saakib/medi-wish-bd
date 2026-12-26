# S3ObjectStorage.java

Source: [`src/main/java/bd/mediwish/storage/S3ObjectStorage.java`](../../../../../../../src/main/java/bd/mediwish/storage/S3ObjectStorage.java)

## Purpose

Ticket 79: Product images in one private S3 bucket under the object key `<namespace>/<key>`. It builds its own `S3Client`, which is not a bean and is closed with the adapter. Operator steps: [image storage in S3](../../../../../../image-storage-s3.md).

## Behavior

| Call | Request | Result |
| --- | --- | --- |
| `put` | `PutObject` with `If-None-Match: *` | `CREATED`. On 412 the stored object is read: equal bytes give `ALREADY_PRESENT`, different bytes `ObjectConflictException`, gone meanwhile unavailable. 409 (a concurrent delete) is unavailable. |
| `get` | `GetObject`, read fully into memory | Bytes and length; only `NoSuchKey` is empty. |
| `delete` | `DeleteObject` | Deleting a missing key succeeds. |

Every other failure, a missing bucket and 403 included, is a `StorageUnavailableException` without cause or message, and the adapter logs nothing. It catches `RuntimeException`, not only `SdkException`: a thread interrupted while it waits for another thread's credential fetch gets an `IllegalStateException`. An invalid key stays an `IllegalArgumentException`.

412 is recognised by the status code, because the JDK client can lose the error body of a large upload. `get` reads the whole object (at most 3 MiB) before it returns: the SDK's time limits stop applying once a stream is handed over, and by then the controller would have sent `200`.

## Client

- Credentials come from `InstanceProfileCredentialsProvider` only (the EC2 instance metadata service). Access keys in the environment, system properties or profile files are never used.
- URL connection HTTP client; connect and socket read 1 s; one attempt 1.2 s; whole call 2.5 s; two attempts in standard mode, set in code.
- Chunked encoding is off: the body is sent as plain bytes with a checksum header.
- No endpoint setting. Tests redirect the SDK with its own `aws.endpointUrlS3` property.

## Time limits

A write holds the Product row lock, and a second writer of that row fails at the JDBC `socketTimeout` of 3 s, so the call limit stays under it; this is not guaranteed. A slow credential fetch or the read after a 412 can add to it (about 6 s in the worst planned case). DNS lookup lies outside every timer.
