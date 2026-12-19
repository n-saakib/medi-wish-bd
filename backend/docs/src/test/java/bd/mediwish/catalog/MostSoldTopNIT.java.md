# `MostSoldTopNIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldTopNIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldTopNIT.java)

Ticket 49 E2E-49-15 (tag `contract`), written test-first: the cut at ten, the tie order (`units DESC`, then Product id ascending) and the read-time listed filter with its back-fill, on one fixed set of thirteen Products (units 13, 12, 11, 10, 10, 8, 7, 7, 5, 4, 3, 2, 1) so no other fixture competes for the ten places. The method order is a, b, d, c because c creates Products.
