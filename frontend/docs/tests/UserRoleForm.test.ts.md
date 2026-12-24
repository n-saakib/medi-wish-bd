# `tests/UserRoleForm.test.ts`

Source: [source](<../../tests/UserRoleForm.test.ts>).

## Purpose

Component units through session/translation providers and the real HTTP client. They cover one permitted role, loaded versions, save/busy/duplicate-submit behavior, lock reasons (self, Super Admin, another Admin and the disabled Admin option), focused bounded failures, stale reload, network retry with the original command, nullable actors, malformed IDs, detail errors (`NOT_FOUND` and `ACCESS_DENIED`, each mounting no child content; the generic message is read on a failed save) and a Customer session redirected to `/account` before detail loads. Route-boundary cases navigate while a prior detail/save is pending and prove the next User remains displayed.

Staff UI correction (2026-10-08): the stale-reload case asserts that focus lands on the username heading after **Reload**, and the detail-error table adds `ACCESS_DENIED` (focused denial, no role form) and `INTERNAL_ERROR` (focused general message).

The deleted-actor history line now expects the shared `d Mon yyyy, h:mm am|pm` time (2026-10-08).

Ticket 13 adds a children-slot case: content is absent until role detail succeeds. Existing no-children, navigation, permission and focus assertions remain unchanged. Navigation cases now also mount the independently loaded profile cards; their existing adapter leaves that route unhandled and the cards use their bounded generic-error state. No existing helper or case needed adjustment.

Ticket 07: the role adapter answers the loaded User's `/account-recovery` route, as the detail now mounts the Account recovery card.
