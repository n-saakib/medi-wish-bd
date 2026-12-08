# `src/app/(staff)/admin/settings/page.tsx`

Source: [source](<../../../../../../src/app/(staff)/admin/settings/page.tsx>).

## Purpose

The Ticket 32 `/admin/settings` route uses the staff layout/header and renders the client [`StoreSettings`](../../../../admin/StoreSettings.tsx.md), which supplies the main landmark and the staff session guard. Metadata uses the translated `storeSettings.pageTitle` ("Store settings"), as `/admin/users` does. Nothing is read on the server; the API decides who may read or change the option.
