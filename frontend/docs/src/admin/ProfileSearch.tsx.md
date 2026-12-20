# `src/admin/ProfileSearch.tsx`

Source: [source](../../../src/admin/ProfileSearch.tsx).

## Purpose

Explicitly submitted, memory-only Admin profile search using the staff guard and the real session client. Opening Profiles sends no profile request. The single labelled input classifies username/mobile/email; controls and oversized usernames render a local no-match without contacting the API. Ordinary empty or space-only input lists visible users after submission.

Results display only full name or No name, username, role, account state, joined month/year and UUID Open links. Loading, empty and generic failure with Try again appear only when reached. New searches/retries clear old rows; page turns retain rows and use the shared pager focus pattern. A single submitted state triggers requests, and effect cleanup ignores late replies, including a later local no-match. Only `ACCESS_DENIED` invokes the stable parent `onDenied`; other failures remain generic. Search text stays out of URLs.

The design reuses existing toolbar/table/pager styles. `tests/ProfileSearch.test.ts` checks submission, classification, recovery, paging/focus, denial and response races through the session/HTTP boundary.

The active-session gate excludes sign-out in progress: private data disappears immediately while remote logout is pending, and effect cleanup prevents late replies from restoring it.

**Ticket 65.** The member-since month cell uses `formatMonth(value, locale)` for the active language; English output is unchanged.
