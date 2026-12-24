# `tests/DiscountManager.test.ts`

Source: [`tests/DiscountManager.test.ts`](../../tests/DiscountManager.test.ts)

Mounted jsdom tests of [`DiscountManager`](../src/catalog/DiscountManager.tsx.md) and its dialog with the real translation and session providers. Strict response reading is proved at the client ([`discounts.test.ts`](discounts.test.ts.md)).

- Page: tab counts, queries and empty states; a click on the selected tab reads nothing on the first page, also while its list is pending, and returns a later page to the first; New discount is disabled while a list loads; the pager range and the empty-page text; an Ended row has no Edit or **End now**; a Moderator is refused before any discount read; a failed list read and Retry.
- Focus: page-turn focus through a held response (emptied page, a nonempty last page, and a user move that wins); the first invalid field and the opener after Cancel; the Edit opener after Escape (native modal inertness is simulated); inside the dialog for **End now** and its confirmation; Tab wrapping in the product and edit dialogs; the selected status tab after update and End, before and after the list reloads.
- Pending commands: a held update or End sends one write despite a double press, and Escape keeps the dialog; a dialog the browser closes by itself during a save opens again and shows the focused failure, and when idle it closes, returns focus to the opener and can be reopened.
- Unknown create: the form is frozen and resent with the same id and fields (a Bangla value is sent in Latin digits); a scheduled create survives Cancel (which reads the list once, also after the browser's close event), a failed refresh and an unrelated Active refresh, with New and Edit disabled and the status tab focused when the opener is disabled.
- Picker: Retry focus for categories and products (success, repeated failure, user move), no target while it has failed, and obsolete search responses ignored.
- Refusals: `403`, `DISCOUNT_ENDED` and larger-than-price keep the dialog and the typed value (also larger-than-price on create); a stale update or End shows the focused warning with the draft, then Reload reads again without announcing a save and the next edit sends the new version.
- Form checks without a write: percent and flat values, start and end dates (today is accepted as the end date of a started discount).

Run `npx vitest run --project unit tests/DiscountManager.test.ts`.
