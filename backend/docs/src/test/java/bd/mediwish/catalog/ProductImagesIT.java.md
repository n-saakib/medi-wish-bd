# `ProductImagesIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ProductImagesIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ProductImagesIT.java)

## Purpose

Product images over real HTTP, PostgreSQL and run-owned filesystem storage, with their failures (eight tests):

- durable upload, replay and conflict, a replay after an edit and a reorder, public `GET`/`HEAD` headers and stored bytes, a no-store `404` for `HEAD` of a missing object, alt versions, restart, images still public and unchanged after the Product is priced, activated and deactivated, replacement, removal and retired ids, with no private file name or alt text in logs;
- malformed bytes, MIME mismatch, oversized files and fields, excessive dimensions, unknown or query-only parts and a cross-Product attachment write neither rows nor objects;
- a storage outage keeps the old image and the retry replaces it once;
- list and upload statement counts stay bounded as images grow;
- commands and removal never touch another Product's images;
- another namespace and a planted production object are never fallback sources;
- a failed deletion and a rolled-back upload remain bounded;
- a failed catalog version bump rolls the upload back and removes the stored object.

Role checks are in `RouteAccessIT`; races are in `ConcurrentProductImageIT`.
