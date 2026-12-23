# `OrderRevisionRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderRevisionRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderRevisionRegressionIT.java)

Ticket 39 IT-39-02 and IT-39-04 rows a to d, f and i, with the revision cap of IT-39-01 (tag `integration`; source tags per method or `regression`).

- Twenty revisions: each record can be calculated from its own lines and names the quantity of the record before; original lines and money fingerprint stay; the twenty-first is refused.
- Three packs to two, the same request again `409`, then one; collected once at the latest payable.
- An ended Discount with a higher price, a changed sale unit, an inactive and a similar Product, or a later 25% Category promotion never reprice, convert or substitute a retained line; the unit price stays 27.00.
- A placement replay after a revision answers with the placement-time figures and writes nothing.

Rows g and h are in `DispatchRegressionIT` and `CodCollectionIT`; row e is in [`OrderRevisionIT`](OrderRevisionIT.java.md).
