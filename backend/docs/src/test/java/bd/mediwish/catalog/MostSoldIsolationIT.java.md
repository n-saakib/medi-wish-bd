# `MostSoldIsolationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldIsolationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldIsolationIT.java)

Ticket 49 E2E-49-19 (tag `security`, `@cross-54-49`), written test-first and modeled on `ReportIsolationIT`: a PRODUCTION and a TESTING instance run side by side on their own schemas. Sales and runs in TESTING never change the PRODUCTION stored ranking, run row or either read, and the TESTING ranking shows its own sales (positive control). The Most Sold tables carry no environment column; isolation comes from the environment, not a row marker.
