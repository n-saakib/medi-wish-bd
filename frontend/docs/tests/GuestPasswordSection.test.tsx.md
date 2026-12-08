# `tests/GuestPasswordSection.test.tsx`

Source: [`../../tests/GuestPasswordSection.test.tsx`](../../tests/GuestPasswordSection.test.tsx)

Ticket 45 component tests for [`GuestPasswordSection`](../src/staffOrders/GuestPasswordSection.tsx.md). They fake the session's `authenticatedFetch`, so the real `regenerateGuestPassword` and its strict answer projection run; the clipboard is mocked and `showModal`/`close` are polyfilled for jsdom. The only password is the synthetic `ABCD-EFGH-JKMN`. They cover:

- **Closed state.** The section shows its heading and **Regenerate password**, no dialog.
- **Validation.** An empty submit shows the three messages, focuses the first method checkbox and sends nothing; a whitespace-only note counts as missing. (The `aria-describedby` links are checked by the browser specs.)
- **Command body.** The methods in `PRODUCTS`, `ADDRESS`, `CALLBACK`, `OTHER` order, the trimmed note, the version prop and a UUID command id.
- **Once-only display.** A fresh verified answer focuses the result heading and shows the password in `translate="no"`; **Copy** writes it to the clipboard and shows "Copied"; `onClosed('reload')` is called only after **Done**, which removes the password.
- **Not verified and replay.** Each shows its notice and no password.
- **Refusals.** A `409` closes and reports `stale`; a `404` closes and reports `reload`; a `400` keeps the dialog with the generic alert and reports nothing.
- **Uncertain retry.** After a lost answer, a `500` or an unreadable answer the dialog stays with "We couldn't confirm the result. Try again." and the fields are disabled while **Record verification** stays enabled, and the retry sends the same command id; Cancel afterwards reports `reload`.
- **New id per opening.** After Done, opening the dialog again and recording sends a different UUID command id.
- **In-flight lock.** While the command is pending, Cancel and **Record verification** are disabled and Escape is ignored.
- **Closing.** Cancel or Escape on an untouched dialog reports `none` and returns focus to **Regenerate password**.
