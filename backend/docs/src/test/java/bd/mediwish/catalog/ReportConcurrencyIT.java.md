# `ReportConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportConcurrencyIT.java)

Ticket 50 IT-50-06 (concurrency), written test-first: a collection, void, re-record or Refund held open by a lock is absent until it commits and then whole; concurrent reads agree; a demotion racing reads gives only `200` or `401`. Waits are observed in PostgreSQL, never slept.
