# `tests/storeSettings.test.ts`

Source: [source](<../../tests/storeSettings.test.ts>).

## Purpose

Ticket 32 unit coverage of the [store settings client](../src/lib/storeSettings.ts.md) with a recording `authenticatedFetch`: the read is a `GET` of `/api/admin/settings/guest-password-email`; the write is a JSON `PUT` of exactly `{"enabled":false}` and an answer that does not echo the value is `INVALID_RESPONSE`; a `403 ACCESS_DENIED` keeps only code and status; the projection accepts exactly one boolean and refuses strings, extra keys, empty objects, arrays and `null`. The cutoff refusals below have no missing-key, array or `null` rows of their own; [`addresses.test.ts`](addresses.test.ts.md) covers the shared `keys` check for those.

## Ticket 38

Adds the cancellation cutoff client units (U-F1): the exact `GET` and `PUT {cutoff}` requests, the echo check, refusals keeping only code and status, and the projection's accepted and refused shapes.
