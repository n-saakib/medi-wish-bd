# `ReportExportSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportExportSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportExportSecurityIT.java)

Ticket 51 IT-51-02 and IT-51-03 (security), written test-first: the export is for Admin and Moderator only (revoked session 401, role changed in SQL 403, no, expired or signed-out token 401, Customer and DeliveryPerson 403; after one warm-up call every shape of a refused caller costs the same number of prepared statements, below the authorized export's, so none is a report statement; the Moderator is demoted by the plain Admin, as `RoleChangePolicy` allows), unsupported or malformed input is `400`, other methods and paths are never 2xx, errors stay JSON for `Accept: text/csv`, and neither the file nor the captured logs (the closed account is asserted CLOSED in SQL before the export) hold a name, contact, identifier, token or figure.
