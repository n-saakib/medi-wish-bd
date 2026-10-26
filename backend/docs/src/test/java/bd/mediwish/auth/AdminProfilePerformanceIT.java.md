# `AdminProfilePerformanceIT.java`

Source: [`src/test/java/bd/mediwish/auth/AdminProfilePerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfilePerformanceIT.java)

## Purpose

Measures complete real HTTP requests through Hibernate statement statistics, including authentication and the committed audit write. One inline SQL CTE seeds 60 synthetic Users and their roles under a unique prefix. Full pages of 1, 20 and 50 must each contain the requested number of results and use equal statement counts; fullness prevents Spring Data's short-page count-query optimization from changing the comparison.

The same real owner has zero and then three addresses created through owner APIs; Admin detail statement counts must stay equal. Exact mobile and email searches each return one seeded User. Every measured request has a positive count no greater than 12. Only observed statement counts are printed; no timings or latency SLA are asserted. Ticket 59 retains load and latency acceptance.

Fixture work is outside measured windows. Statistics are reset immediately before each request and their prior enabled setting is restored in `finally`; this application-owned fixture runs sequentially. Search strings, contacts and address fields join the existing captured-output privacy checks. No measurement helper or production probe is added. Result/address bounds are also covered by the rules and real projection tests.
