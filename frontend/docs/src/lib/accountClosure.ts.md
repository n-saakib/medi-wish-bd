# `src/lib/accountClosure.ts`

Source: [`src/lib/accountClosure.ts`](../../../src/lib/accountClosure.ts)

## Purpose and behavior

The account closure client (Ticket 46). Both calls go through the session's `authenticatedFetch` (Bearer token, one refresh and retry on `401`) and answer the same three-key view `{state, requestedAt, openItems}`:

- `loadClosure(session)` - `GET /api/user/me/closure`, the progress read;
- `requestClosure(session, currentPassword)` - `POST /api/user/me/closure` with exactly `{"currentPassword": ...}`; the password is sent untrimmed and is never logged or kept.

`projectClosure(body)` returns `undefined` (read as `INVALID_RESPONSE`) unless the keys are exactly `openItems`, `requestedAt` and `state`, `state` is `ACTIVE` or `CLOSURE_REQUESTED`, `requestedAt` is `null` or a UTC ISO instant, and `openItems` is a non-negative safe integer. Only `200` is accepted; other answers keep their bounded `ApiError` code (`CURRENT_PASSWORD_INVALID`, `ACCOUNT_CLOSING`, `TOO_MANY_ATTEMPTS`, `ACCESS_DENIED`, ...). Exports the types `ClosureView` and `ClosureState`.

## Verification

[`accountClosure.test.ts`](../../tests/accountClosure.test.ts.md) (U-F1).
