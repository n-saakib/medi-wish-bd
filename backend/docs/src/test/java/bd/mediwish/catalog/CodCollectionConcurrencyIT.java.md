# `CodCollectionConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionConcurrencyIT.java)

Ticket 42 IT-42-06 a-f (tag `concurrency`; cross-08/41; 15 s socket timeout; rows a-e queue both commands behind a blocker on the Order row and release it only once `awaitBlocked` sees both waiting, row f starts behind a barrier): two records at one version by Moderator and Admin with different amounts have one winner whose amount is stored; a double submit records once; a record at the Out version races Delivered in both orders and never writes a row; a record and a void at one version, and two voids, have one winner; a record raced with the recording Moderator's demotion answers `200` with one row or `401` with nothing written, never `403` or `500`.
