# `tests/ProfileSearch.test.ts`

Source: [source](../../tests/ProfileSearch.test.ts).

## Purpose

Mounted public behavior through real session/translation providers and a controlled exact-path HTTP adapter. Cases verify no profile request before submission; classified body-only searches, unfiltered ordinary whitespace, local no-match for controls and oversized usernames, bounded rows and UUID links, empty/unnamed/closing states, and pager focus with submitted filters.

Recovery checks one request per retry and removal of errors/old rows. Deferred responses prove new searches hide prior rows, newer responses win and local no-match invalidates an old request. `ACCESS_DENIED` reaches the parent denial boundary, while another code on a `403` (`INTERNAL_ERROR`) stays a generic alert.

Held real-client logout cases cover both loaded and pending data: sign-out must hide private fields immediately, and a late response cannot restore them while logout is pending.
