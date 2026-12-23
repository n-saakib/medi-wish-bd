# `tests/ProfileSearch.test.ts`

Source: [source](../../tests/ProfileSearch.test.ts).

## Purpose

Mounted public behavior through real session/translation providers and a controlled exact-path HTTP adapter. Cases verify no profile request before submission; a classified body-only search (the classification of raw text is tested in [`adminProfiles.test.ts`](adminProfiles.test.ts.md)), bounded rows and UUID links, empty/unnamed/closing states, and pager focus with submitted filters.

Recovery checks one request per retry and removal of the error when rows return, then that a later failure leaves no earlier row and is not a denial. Deferred responses prove new searches hide prior rows, newer responses win and local no-match invalidates an old request. `ACCESS_DENIED` reaches the parent denial boundary, while a `500` and another code on a `403` (`INTERNAL_ERROR`) stay a generic alert.

Held real-client logout cases cover both loaded and pending data: sign-out must hide private fields immediately, and a late response cannot restore them while logout is pending.
