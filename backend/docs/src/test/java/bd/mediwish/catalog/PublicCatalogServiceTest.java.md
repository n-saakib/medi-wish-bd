# `PublicCatalogServiceTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java)

Mockito tests of the public read model: category mapping and unknown or inactive categories, fixed 24-item pages, one batched image and price read with unpriced Products left out, no medicine fields on equipment, and Product details.

Discounted products (Ticket 18 U1-01 to U1-08, U1-14): only candidates with an applied Discount; ordered by exact saving share, then name ignoring case, then id; at most five, with one image read for those five and one calendar read. The real queries are proven on PostgreSQL.
