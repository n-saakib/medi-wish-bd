# `ReportIsolationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportIsolationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportIsolationIT.java)

Ticket 50 IT-50-08 (security, recovery row), written test-first: TESTING activity is absent from the PRODUCTION report and present in the TESTING one, and a TESTING start on the PRODUCTION schema is refused and leaves the report unchanged. Ticket 51 edit (@cross-54-51): row a also checks that the CSV export holds only its own environment's activity. The javadoc names `047-account-closed` as the changelog tail.
