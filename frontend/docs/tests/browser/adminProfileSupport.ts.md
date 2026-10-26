# `tests/browser/adminProfileSupport.ts`

Source: [source](../../../tests/browser/adminProfileSupport.ts).

## Purpose

Exact profile summary/detail/address key sets for the Ticket 13 API contract, plus task-schema-guarded SQL helpers. `profileAccessRowIds` reads only one subject's `PROFILE_VIEW` ids ordered by occurrence/id, keeping simultaneous browser-project activity separate. `profileAccessRowsById` reads only previously captured UUIDs and returns id/kind/nullable subject/actor metadata so the demo can prove audit retention after deletion. Empty id input returns no rows without SQL. `deleteUser` removes only a checked synthetic username from this run's schema as the completed-closure stand-in.

Every helper calls `checkedTarget` before constructing SQL. UUID arguments are validated before reaching SQL; no secrets, names, contacts, dates, addresses or search values are stored in audit projections. `tests/adminProfileSupport.test.ts` mocks child_process to verify SQL and unsafe schema/id/username refusal without invoking PostgreSQL.
