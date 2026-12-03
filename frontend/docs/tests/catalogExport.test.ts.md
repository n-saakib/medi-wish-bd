# `tests/catalogExport.test.ts`

Source: [`tests/catalogExport.test.ts`](../../tests/catalogExport.test.ts)

Ticket 22 unit tests (jsdom) for [`src/lib/catalogExport.ts`](../src/lib/catalogExport.ts.md), with a fake `authenticatedFetch` that answers one synthetic response.

| ID | Case |
| --- | --- |
| F-1 | `exportPath('csv', {})` is `/api/staff/products/export?format=csv`; an unset review filter is left out. |
| F-2 | All four filters are sent, encoded, after `format`; `page` and `size` never are. |
| F-3 | A `200` with `text/csv;charset=UTF-8` and `medi-wish-catalog-20200115.csv` resolves with the body and that name; the request path drops `page`. The Excel type and name are accepted for `xlsx`. |
| F-4 | Missing, name-less, path-like (`../../evil.exe`), wrong-extension and malformed-date dispositions fall back to `medi-wish-catalog.<format>`. |
| F-5 | `text/html`, `text/csvx`, the other format's type or a missing `Content-Type` rejects with `INVALID_RESPONSE`; `Text/CSV ; charset=UTF-8` is accepted. A body that errors while being read rejects with `REQUEST_FAILED`. |
| F-6 | `403`, `400` and `500` envelopes reject with their code and map to `accessDenied`, `checkDetails` and `genericError`. |
| F-7 | `saveFile` clicks one attached anchor with the object URL and `download` name, removes it, and revokes the URL only after `revokeDelayMs` (fake timers), never synchronously. |

Runs in `npm run test:unit`; it needs no API or database.
