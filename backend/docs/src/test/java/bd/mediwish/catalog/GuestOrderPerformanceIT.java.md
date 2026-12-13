# `GuestOrderPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderPerformanceIT.java)

Ticket 30 P-1 with Hibernate statement statistics: a lookup is one statement (the credential, no line), a read is two (Order and lines), and a 50-line Order costs the same statements as a 1-line one. 1 test.

Ticket 35 (W21): one tracked read is 4 statements, adding the payment and refund reads.
