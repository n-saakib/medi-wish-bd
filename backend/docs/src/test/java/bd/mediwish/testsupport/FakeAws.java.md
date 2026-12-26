# `FakeAws.java`

Source: [`src/test/java/bd/mediwish/testsupport/FakeAws.java`](../../../../../../../src/test/java/bd/mediwish/testsupport/FakeAws.java)

## Purpose

Ticket 79: S3 and the EC2 instance metadata service on one JDK `HttpServer` (`127.0.0.1`, random port, virtual threads), so no test reaches AWS. `start()` points the SDK at it through its own system properties (`aws.endpointUrlS3`, `aws.ec2MetadataServiceEndpoint`), keeps inherited variables from switching it off, and replaces the developer's `~/.aws` files with run-owned empty ones. `property(name, value)` sets one more; `close()` restores them all, so the fake is opened before the application and closed after it. The IP address makes the SDK send path-style requests. `REGION` (`zz-fake-1`) is no real region.

## Behavior

- `settings()` selects provider `s3` with `BUCKET` and `REGION`; the application has no endpoint setting.
- `PUT` is create-only: it answers 400 to an `aws-chunked` body or a missing `If-None-Match: *`, and 412 when the object exists. `GET` answers the bytes or 404 `NoSuchKey`; `DELETE` answers 204.
- The metadata service is IMDSv2 only: a token, then the role name and synthetic credentials that expire in six hours, both 401 without the token.
- `objects()` is the live store by path `/<bucket>/<key>`. `requests()` records method, path, `Authorization` and `x-amz-security-token` of every request; signatures are not verified.

## Faults

`fail(method, status, code, times)` answers an S3 error whose message is `DETAIL`, and changes nothing. `stall(method, ...)` fails to answer in one of three ways: `NO_ANSWER` sends nothing (a `PUT` has stored first), `HALF_BODY` sends half of a `GET` body and then nothing, and `DRIP` sends a `GET` body one byte about every 300 ms, so no read times out; the drip ends after 30 bytes, so a client with no overall limit fails a test instead of hanging it. `stallMetadata()` silences the metadata service. A count of `ALWAYS` lasts until `clearFaults()`, which also lets stalled requests go.
