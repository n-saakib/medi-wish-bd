# `src/storefront/useProductSearch.ts`

Source: [`src/storefront/useProductSearch.ts`](../../../src/storefront/useProductSearch.ts)

## Purpose and behavior

`useProductSearch(request, { delayMs, search })` runs a search as the Customer types (Ticket 19, P20) and returns `{ status, data, retry }`.

- `null` or fewer than 2 characters after normalization: `short`, no data, nothing sent. The earlier answer is forgotten, so the next query starts as `loading` with no old data or error.
- The request key uses the normalized text, so changes in spacing alone send nothing new; the sent request carries the normalized `q`.
- Otherwise `loading` until the answer for the current input arrives; the previous data stays visible meanwhile. The request is sent after a 250 ms pause, so quick typing sends one request.
- A new input or unmount clears the timer and aborts the request in flight. Each effect run owns a `current` flag, so an older answer that still arrives is dropped and never replaces newer data.
- A failure gives `error` (old data kept); `retry()` sends the same request again.

The status is derived during render from the key of the last settled answer. State is set from asynchronous callbacks, plus one guarded reset during render when the query becomes short.

## Verification

[`useProductSearch.test.tsx`](../../tests/useProductSearch.test.tsx.md) uses fake timers and deferred answers.
