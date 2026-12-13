# `CodCollectionRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionRecoveryIT.java)

Ticket 42 IT-42-06 g-i (tag `recovery`): a database connection lost while a record waits for the Order row lock answers `500 INTERNAL_ERROR` with nothing written and the retry succeeds once; a failure at commit (insert trigger on `cod_collections` or update trigger on `orders` for a record; update triggers on `cod_collections` and `orders` for a void, installed after the fixtures) rolls the whole command back and the retry succeeds once; recorded and voided collections, their staff details, versions and the active total survive an application restart.

Ticket 35 (W21): the record failure loop also fails `refund_requests` writes, and after each retry the Order has exactly one `COLLECTION_EXCESS PENDING_REVIEW 4.00` request.
