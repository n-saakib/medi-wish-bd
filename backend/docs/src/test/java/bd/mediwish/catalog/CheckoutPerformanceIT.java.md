# `CheckoutPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutPerformanceIT.java)

Ticket 25 P-1 (tag `performance`): with Hibernate statistics, a guest and an account placement of 50 lines prepare as many SQL statements as one of a single line (no per-line queries), after a warm-up; bodies are built before the counters are cleared. Counts and elapsed milliseconds are printed as `Ticket 25 P-1 ...`. 2 tests.
