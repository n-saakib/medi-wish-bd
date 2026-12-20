# `src/admin/UserList.tsx`

Source: [source](<../../../src/admin/UserList.tsx>).

## Purpose

The Admin's client list, loaded only in a staff session. The API decides whether that staff member is an Admin. The component renders usernames, one role, joined month and UUID Open links, with loading, empty, focused error and access-denied states.

Search and exact-role filters apply on submission and remain in component memory. Pagination carries applied filters; a new search resets page zero. The POST form has no named search controls, so native submission cannot serialize a username into a URL. Late search responses are ignored after a filter change or unmount. The static design supplies the toolbar/table/pager. Roles remains the default mode; accessible pressed Roles/Profiles pills switch memory-only mode. Profiles mounts `ProfileSearch`, which makes no profile request until submission. Its stable denial callback uses the existing focused-denial boundary without repeating requests when an unrelated Roles response finishes. Profile search supplies bounded name/account summaries; contact data stays out of both lists. `tests/UserList.test.ts` covers filtering, paging, guards, privacy and recovery.

Staff UI correction (2026-10-08): when the list request is refused with `ACCESS_DENIED`, the page keeps only its heading and the focused denial alert; the search form, table and pager are not rendered. The API stays the authority: there is no client-side role check, and a generic failure still keeps the form so another search can recover.

Paging keeps keyboard focus in the pager through [`usePagerFocus`](../shell/usePagerFocus.ts.md): when the pressed Previous or Next becomes disabled on the first or last page, focus moves to the other pager button. The range text is a polite live region.

**Ticket 65.** The member-since month cell uses `formatMonth(value, locale)` for the active language; English output is unchanged.
