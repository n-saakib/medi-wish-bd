# `AdminProfileAuditIT.java`

Source: [`src/test/java/bd/mediwish/auth/AdminProfileAuditIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfileAuditIT.java)

## Purpose

Correlates committed audit records to each HTTP response X-Request-ID. Detail and each of username/mobile/email/unfiltered searches commit exactly one nine-column metadata row. UUID/time fields are typed; actor, subject, kind, data groups, filter kind, result count and request ID are checked exactly, leaving no column for personal values or search text.

Invalid, denied and missing-subject requests create zero correlated rows. Successful responses are no-store. Each test checks captured output against tracked synthetic data and credentials. Foreign-key deletion retention is verified separately by AdminProfileMigrationIT.
