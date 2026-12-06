# `tests/cartStore.test.ts`

Source: [`tests/cartStore.test.ts`](../../tests/cartStore.test.ts)

## Purpose

jsdom unit coverage for the [cart store](../src/cart/cartStore.ts.md) (Ticket 23): add, sum and keep the first shown values (U-F1, U-F2); cap at 99 (U-F3); refuse a 51st line (U-F4); clamp quantities (U-F5); remove (U-F6); unknown ids change nothing (U-F7); `parseStoredCart` drops each bad line kind, duplicates and unknown keys, keeps 50 of 60 lines and gives an empty cart for a wrong shape or version (U-F8–U-F10); reading never writes (U-F11); `sessionStorage` only (U-F12); blocked storage, including a throwing getter (U-F13); `clearCart` (U-F14); `acknowledgePrices` for a matching, a stale and an unchanged quote; the module reads no storage at import and a `useCartCount` reader renders 0 on the server and the stored count after `hydrateRoot` (U-F15); the snapshot is stable until a write (U-F16).

**Ticket 24.** T24 U-F1–U-F5 cover storage version 2: a version 1 value read, a merge id created and saved before use, a new id on each selection change but not on `acknowledgePrices`, a malformed id read as `null`, and `clearCart` forgetting it. Changed on purpose: the U-F10 "unknown version" case now uses version 3 (version 2 is read), and U-F11/U-F12 expect `{v:2, mergeId, lines}`.
