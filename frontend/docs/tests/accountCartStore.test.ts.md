# `tests/accountCartStore.test.ts`

Source: [`tests/accountCartStore.test.ts`](../../tests/accountCartStore.test.ts)

## Purpose

jsdom unit coverage for the [account cart store](../src/cart/accountCartStore.ts.md) against the fake account-cart server in [`fakeApi.ts`](fakeApi.ts.md): T24 U-F10–U-F16 sync (one read; one merge with the stored id and no read after it; a version 1 guest cart given an id before sending; a failed merge kept for Try again with the same id; a closing account keeps the guest lines and does not retry; an answer for an earlier session dropped; one sync per generation; a reload while the merge is on its way waits for it) and a failed first read with Try again; a closing account without guest lines is read-only from its first read and sends no write, and a later `ACTIVE` read lifts it (added 2026-12-06); T24 U-F17 optimistic edits sent as at most two absolute PUTs, a new line shown at once, removal as DELETE; T24 U-F18 a failed command, `CART_FULL` and `ACCOUNT_CLOSING`, and `CART_FULL` that drops another Product's queued edit also reporting `updateFailed`; T24 U-F19 reset drops queued commands and late answers; Rec-4 an older answer never replaces a newer copy; seen prices marked once per changed set, and asked again after a failed attempt; T24 U-F20 the store writes no web storage key of its own.
