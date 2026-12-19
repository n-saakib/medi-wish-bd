# `ReportExportRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportExportRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportExportRegressionIT.java)

Ticket 51 IT-51-04 and IT-51-05, written test-first: the catalog XLSX export and the guest search are unchanged (the guest search body is compared before and after the report exports; the XLSX by status, content type and file magic, not byte for byte, since a workbook may carry a creation time) and the report file stays one header and one row without identifiers; a connection lost during the aggregate is the bounded JSON `500` with no partial file and the retry succeeds; four exports and a summary read beside a held collection write are each before-or-after and equal after release.
