# `DiscountControllerTest.java`

Source: [`src/test/java/bd/mediwish/catalog/DiscountControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DiscountControllerTest.java)

MockMvc with the real request parser, exception advice and correlation filter. Unknown keys, a number for the value, a non-object body, an unknown `kind` or `targetType` and a date outside `YYYY-MM-DD` or the calendar are 400 before the service; so are a create without any required key, a malformed path ID or extra key on update and end, a missing or unknown status, a negative page and a page size outside 1 to 50. Spellings are exact: a lower-case status, a non-numeric page, a short ID, a text version and a percent-spelled value are refused too. It pins the whole `DiscountView` JSON, 201 on create and 200 on replay, the list counts and the forwarded update and end versions.
