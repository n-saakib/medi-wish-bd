# `src/lib/accountClosure.ts`

Source: [`src/lib/accountClosure.ts`](../../../src/lib/accountClosure.ts)

## Purpose and behavior

The account closure client (Ticket 46). Both calls go through the session's `authenticatedFetch` (Bearer token, one refresh and retry on `401`) and answer the same three-key view `{state, requestedAt, openItems}`:

- `loadClosure(session)` - `GET /api/user/me/closure`, the progress read;
- `requestClosure(session, currentPassword)` - `POST /api/user/me/closure` with exactly `{"currentPassword": ...}`; the password is sent untrimmed and is never logged or kept.

`projectClosure(body)` returns `undefined` (read as `INVALID_RESPONSE`) unless the keys are exactly `openItems`, `requestedAt` and `state`, `state` is `ACTIVE`, `CLOSURE_REQUESTED` or (Ticket 47) `CLOSED`, `requestedAt` is `null` or a UTC ISO instant, and `openItems` is a non-negative safe integer. Only `200` is accepted; other answers keep their bounded `ApiError` code (`CURRENT_PASSWORD_INVALID`, `ACCOUNT_CLOSING`, `TOO_MANY_ATTEMPTS`, `ACCESS_DENIED`, ...). Exports the types `ClosureView` and `ClosureState`.

Ticket 47: `CLOSED` is the terminal state. `requestClosure` answers it when the Customer had nothing open, because the backend completes closure in the same transaction; a `GET` can answer it only for a read that authenticated just before a completion committed. Callers must not treat it as a closing view: [`AccountClosure`](../account/AccountClosure.tsx.md) signs the visitor out. The Customer profile, address book and cart projections stay two-valued and refuse `CLOSED` as an invalid response.

## Verification

[`accountClosure.test.ts`](../../tests/accountClosure.test.ts.md) (U-F1).
