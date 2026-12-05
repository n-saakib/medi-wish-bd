# `tests/browser/accountCartOutage.spec.ts`

Source: [`../../../tests/browser/accountCartOutage.spec.ts`](../../../tests/browser/accountCartOutage.spec.ts)

Ticket 24 E2E-24-07: what the Customer sees when the account cart cannot be reached. Failures are network errors injected for this page's cart requests (`failAccountCart`, `failMerge`); slow answers are held after the server applied them (`holdAccountCart`), and a lost answer is a request the server applied followed by a dropped connection (`loseAccountCartAnswer`; the replay test). The jar and PostgreSQL stay up, so the server side is still asserted.

- **Failed merge** (`@cross-23-24`): sign-in still succeeds; `/cart` shows the account cart and the `mergeFailed` alert with **Try again**; the guest lines and their `mergeId` stay in the tab and nothing is merged. A reload retries with the same `mergeId`. After the outage **Try again** merges exactly once, the alert goes and the guest key is removed; a further reload merges nothing.
- **Lost answer** (`@regression`): a merge the server applied whose answer never arrived is sent again after a page load and answered `replayed: true`; the quantity is summed once.
- **Failed read**: `/cart` shows `loadFailed` with **Try again**, never the empty state or a stale line; a card shows no stepper; **Try again** loads the cart.
- **Failed line command**: Increase and **Remove** on `/cart` return to the server value with `updateFailed`; **Add** on a card and on the Product page (each pressed once that page's account cart read has answered, via [`loadWithAccountCart`](cartSupport.ts.md)) fail the same way and store no guest line; the server cart is unchanged and the control works after the outage.
- **Loading** (`@a11y`): while the read is held `/cart` shows the loading text, not the empty state; **Add** on cards and the Product page is disabled with `aria-busy`; the header shows no count; the controls show the account cart once the answer arrives.

Tags: `@t24`, `@t24-T5`, `@t24-ui`, `@outage`. Written test-first on 2026-12-05.
