# `LocaleIndependenceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/LocaleIndependenceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/LocaleIndependenceIT.java)

Ticket 65 IT-65-03 (tags `integration`, `regression`; AC4, AC8; @cross-22-65, @cross-51-65). The application runs with `app.i18n.default-locale=bn`. 3 tests:

- **JSON reads.** A Product, a cart quote, a staff Order detail and a report summary are read with `Accept-Language` `bn`, `en` and none; the bodies are byte-equal once `requestId`, `asOf`, `dataAsOf` and `generatedAt` are blanked, all are `application/json`, and none holds a Bengali digit.
- **Catalog export.** CSV and XLSX keep the 20 contract headers, `Content-Type`, `Content-Disposition` and every cell; the CSV bytes are equal.
- **Report CSV.** `Content-Type`, `Content-Disposition` and the text (with the time stamps masked) are equal and hold no Bengali digit.

Green today; it fails if T4 lets the locale reach data, a number format or a file name.
