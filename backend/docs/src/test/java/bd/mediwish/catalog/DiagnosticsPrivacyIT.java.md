# `DiagnosticsPrivacyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DiagnosticsPrivacyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DiagnosticsPrivacyIT.java)

Ticket 53 redaction. IT-53-09: with overdue, exhausted and server-error alerts active, the Admin health body, every metric with its tags, every alert email and the captured output hold none of the synthetic secrets (guest password forms, recipient name, address line, mobiles, email in both cases, the raw search term, bearer tokens and the refresh cookie, Tracking Numbers); `http.server.requests` `uri` tags are templates and the only custom tag is `step`. IT-53-10 (`@cross-03-53`, before the exports): registering another User with the customer's email in capital letters answers `409 DUPLICATE_USER` with the email in neither form; both forms and the new mobile are among the secrets. 1 test.
