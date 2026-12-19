# `AccountState.java`

Source: [`AccountState.java`](../../../../../../../src/main/java/bd/mediwish/user/AccountState.java)

Persisted User account state, mirrored by the `ck_users_account_state` CHECK. `ACTIVE` permits edits; `CLOSURE_REQUESTED` (Ticket 46) leaves profile reads available and blocks every profile or mobile mutation while existing Orders finish; `CLOSED` (Ticket 47, changeset `047-account-closed`) is terminal: profile, contacts, address book, cart and credentials are removed and nothing leaves the state.

Ticket 46: `AccountClosureService.request` is the only code that sets `CLOSURE_REQUESTED`, through `User.requestClosure`. Ticket 47: `AccountClosureCompletion` is the only code that sets `CLOSED`, through `User.completeClosure`. Every `state != ACTIVE` guard (profile, address, cart, checkout, `ProfileRules.requireEditable`) refuses a `CLOSED` account with `409 ACCOUNT_CLOSING`; `AdminProfileRules.VISIBLE_STATES` leaves it out, so Admin profile views never show it.
