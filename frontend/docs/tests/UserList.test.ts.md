# `tests/UserList.test.ts`

Source: [source](<../../tests/UserList.test.ts>).

## Purpose

Component units through real session/translation providers and the real session client with a synthetic HTTP adapter. They protect bounded rows and UUID links, loading/empty states, focused errors and retry, submitted filters, paging with applied filters, pagination reset, late-search suppression and a Customer session redirected to `/account` without loading user data. Each staff session restores as `adminUser`, whose `ADMIN` role makes it staff.

Staff UI correction (2026-10-08): an `ACCESS_DENIED` list shows the heading and the focused denial with no form, search field or table; the recover-on-another-search case now covers the generic error only.

Only the Super Admin's row carries a chip beside the username.

A pager regression checks that keyboard focus moves to Previous when Next loads the last page. The same case reads the page heading, the four column headings, the table name, the UUID link and that a mobile present in the response is not rendered.

Ticket 13 adds default Roles/Profiles pressed-mode behavior, no initial profile request, profile denial using the existing only-alert boundary, and a deferred Roles response proving the stable denial callback does not trigger a second profile search. All existing Ticket 08 assertions remain unchanged.
