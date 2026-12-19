# `MostSoldTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldTestApiTest.java)

Ticket 49 E2E-49-05, no database: the pure parts of `MostSoldTestApi`. The fixed instants agree with each other and lie in the real past; `Run.of(asOf)` gives the Dhaka date, its 30-day window and the instant as `computed_at`; the public and staff checkers accept the planned bodies and refuse every deviation (key order, a missing or extra key, more than ten items, a window not 30 days, units that are not positive integers or that rise); and a hand-built three-Order state yields the hand-computed ranking, with the tie order `units DESC, product_id ASC`.
