# `StaffMostSoldControllerTest.java`

Source: [`src/test/java/bd/mediwish/catalog/StaffMostSoldControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/StaffMostSoldControllerTest.java)

Ticket 49 U-B5 (UT-49-03), written test-first: the staff controller and serialization over a mocked service. Keys are `calculatedAt, windowStart, windowEnd, items[{productId, name, saleUnit, units}]` in that order; a never-calculated store serializes the three timestamps as `null` (never omitted) and `items: []`; the response is no-store with correlation and no cookie. Any query string (a key, a repeated key, an empty value, a bare `?`, a 10 KiB value) is `400 INVALID_REQUEST` with the service never called and nothing echoed; no query string reads once.
