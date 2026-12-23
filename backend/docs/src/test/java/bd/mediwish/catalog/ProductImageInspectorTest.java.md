# `ProductImageInspectorTest.java`

Source: [`src/test/java/bd/mediwish/catalog/ProductImageInspectorTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ProductImageInspectorTest.java)

Synthetic PNG and JPEG fixtures. Pixels are re-encoded and hidden data (a trailing PNG payload, JPEG Exif) is dropped; a second JVM gets the same sanitized hash. Mismatched, executable and truncated bodies and damaged JPEG or PNG pixel data are refused, each side is bounded at 4096 before pixels are allocated, and the re-encoded bytes must fit the configured limit even when the upload does.
