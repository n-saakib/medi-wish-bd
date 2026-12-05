# `tests/browser/catalogCacheSmoke.spec.ts`

Source: [`../../../tests/browser/catalogCacheSmoke.spec.ts`](../../../tests/browser/catalogCacheSmoke.spec.ts)

Ticket 20 T7 smoke cases on the main site (3115).

- **E2E-20-25**: a staff rename shows on the next load of the Product page; the version increases by exactly one; the edit-to-visible journey (not the setup) takes under 20 s.
- **E2E-20-26**: an anonymous edit answers `401 AUTHENTICATION_REQUIRED`, leaves the version and the Product unchanged, and the page still shows the old name.

Tags: `@t20 @t20-T7 @smoke @smoke-20`.
