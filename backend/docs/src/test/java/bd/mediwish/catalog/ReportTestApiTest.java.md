# `ReportTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportTestApiTest.java)

Database-free unit tests of `ReportTestApi`: the fixture weeks, Dhaka instants, query builders, `Figures` arithmetic and the strict C3 body check (accepted forms and refused deviations). Ticket 51 adds the CSV reader and checker (a well-formed file, malformed files, the plan example with a negative net, every deviation of the file and its headers) including a blank line between or after the records. The byte-body path of the statement counter needs the running stack and is covered by IT-51-01a and IT-51-02a.
