# `tests/browser/adminProfileSupport.ts`

Source: [source](../../../tests/browser/adminProfileSupport.ts).

## Purpose

The exact profile detail key set for the Ticket 13 API contract, plus task-schema-guarded SQL helpers. `profileAccessRowIds` reads only one subject's `PROFILE_VIEW` ids ordered by occurrence/id, keeping simultaneous browser-project activity separate.

The reader calls `checkedTarget` before constructing SQL. Its UUID argument is validated before reaching SQL; no secrets, names, contacts, dates, addresses or search values are stored in audit projections. `tests/accountHelpers.test.ts` checks, with child_process mocked, that a non-UUID id is refused before any SQL.
