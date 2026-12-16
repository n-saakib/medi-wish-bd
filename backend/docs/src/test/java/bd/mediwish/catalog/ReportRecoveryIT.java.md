# `ReportRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportRecoveryIT.java)

Ticket 50 IT-50-07 (recovery), written test-first: a connection lost while the report statement waits gives a bounded `500` without figures and the retry is `200`; a restart gives the same figures. There is no cache case because the server caches nothing.
