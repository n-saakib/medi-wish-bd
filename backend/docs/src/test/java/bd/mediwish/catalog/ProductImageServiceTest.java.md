# `ProductImageServiceTest.java`

Source: [`src/test/java/bd/mediwish/catalog/ProductImageServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ProductImageServiceTest.java)

`ProductImageService` with mocked repositories, storage and inspector and a lightweight transaction manager; database constraints need the PostgreSQL integration tests.

- Authorization precedes decoding; an unknown Product, an invalid image, unavailable storage or an object conflict saves nothing.
- Replay, another Product's or a retired identity, the eight-image limit and the under-lock recheck write no object.
- A rolled-back upload deletes only an object this request created and no row uses; a failed compensation keeps the original error. A delete runs after commit and its failure keeps the success; both log only the exception class.
- A stale alt text or order is refused, the same order writes nothing, a rolled-back remove deletes nothing and a replacement retires the old image.
- Decoding is bounded and failed decodes release their permit.
- Upload, alt text, a moving reorder and removal mark the catalog changed; no replay or refusal does.
