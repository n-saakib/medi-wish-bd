# `GuestOrderPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderPerformanceIT.java)

Ticket 30 P-1 with Hibernate statement statistics: a lookup is one statement (the credential, no line), a read is three (Order, lines and the Ticket 38 cancellation cutoff), and a 50-line Order costs the same statements as a 1-line one. 1 test.
