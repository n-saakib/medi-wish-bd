# `CodCollectionTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionTestApiTest.java)

Ticket 42 unit test of the pure parts of `CodCollectionTestApi`: the record and void bodies carry exactly the contract keys in order, amounts and times are formatted as the client sends them, `expectPayment` accepts the plan's C4 examples (not collected; a voided mistake then a corrected record with excess 4.00; a shortfall) and refuses every deviation (missing or extra key, wrong method, payable differing from the total or at the wrong scale, state, collected or excess disagreeing with the active entry, a voided entry without its void fields, an active entry with a voider, a missing note on a differing amount, a non-positive or scale-less amount, two active entries).

Ticket 35 (W21): the examples carry the six A7 refund keys after `collections`; a payment without `refunds`, or with Ticket 42's six keys alone, is refused.
