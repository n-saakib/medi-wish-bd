# `ProductImageS3IT.java`

Source: [`src/test/java/bd/mediwish/catalog/ProductImageS3IT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ProductImageS3IT.java)

## Purpose

Ticket 79: Product images with provider `s3` over real HTTP and PostgreSQL, against [`FakeAws`](../testsupport/FakeAws.java.md). The fixture starts with `local` and restarts with other storage settings on the same schema.

| Test | What it proves |
| --- | --- |
| `theImageJourneyRunsInS3WithOnlyTheInstanceRole` (`sanity`) | Upload (the stored object decodes as the 3 x 2 image), repeat, conflicts, public `GET`/`HEAD`, a create-only refusal by S3, replacement, removal and a lost object behave as with `local`, with nothing on the disk. Every S3 request is signed with the instance role's credentials although other keys and a region are planted as SDK properties and a profile file. No response or log line holds the bucket, a key or a credential. |
| `anS3RefusalOutageOrStallEndsInTimeWithoutDetail` | A silent metadata service (recovering without a restart), a `PUT` refused or stored but unanswered, a refused or half-sent `GET` (both `no-store`) and a refused `DELETE` (the request is made): each answer within 9 seconds, `503 STORAGE_UNAVAILABLE` or, for removal, 204; the old image survives a failed replacement, the retry succeeds, and no detail leaks. |
| `theSettingDecidesWhereImagesLiveWithNoFallback` | With `local` (bucket and region still set) the fake gets no request and the bean is `LocalObjectStorage`; after a switch to `s3` the local image is looked for in S3, answered 404 and its file untouched, and it returns with `local`. |

Written test-first: the cases need the S3 adapter.
