# `tests/storeSettings.test.ts`

Source: [source](<../../tests/storeSettings.test.ts>).

## Purpose

Ticket 32 unit coverage of the [store settings client](../src/lib/storeSettings.ts.md) with a recording `authenticatedFetch`: the read is a `GET` of `/api/admin/settings/guest-password-email`; the write is a JSON `PUT` of exactly `{"enabled":false}` and an answer that does not echo the value is `INVALID_RESPONSE`; a `403 ACCESS_DENIED` keeps only code and status; the projection accepts exactly one boolean and refuses strings, extra keys, empty objects, arrays and `null`.
