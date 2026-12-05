# ProductImageServiceTest.java

Verifies replay without writes, cross-Product and retired identity rejection, eight-image limit, mandatory stale alt checks, including unchanged text, compensation ownership/reference safeguards, and synchronous after-commit deletion with success preserved when storage deletion fails. Uses a lightweight transaction manager for synchronization behavior; database constraints need real PostgreSQL integration coverage.



Additional cases verify authorization before decode, invalid input/storage failures, under-lock replay/retirement, no deletion after remove rollback, original error preserved if compensation fails, replacement positioning/retirement/deletion, and decoder saturation with permit release after failed inspection.

Captures after-commit/compensation warnings to assert exactly the exception class with no attached cause or diagnostic text. Also verifies bounded create-only storage conflict translation.

Ticket 20 adds two cases with a Mockito `CatalogVersion`: upload, alt text, a moving reorder and removal each mark the catalog changed; an upload replay, a reorder to the same order, a stale reorder or alt text and an upload over the image limit do not. The test images now carry a content type so reorder views can build public paths.
