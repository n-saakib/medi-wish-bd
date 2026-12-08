# `ControlledNotificationProviders.java`

Source: [`src/test/java/bd/mediwish/catalog/ControlledNotificationProviders.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ControlledNotificationProviders.java)

Ticket 26 controlled SMS and email providers (implementation plan 3.7). An explicit launch source passed to `DiscountTestApi.start`/`TestApplication` (as `MovableDiscountCalendar`), never component-scanned; it registers `@Primary` `SmsGateway` and `EmailTransport` beans that delegate to one static `respond`.

| Member | Behavior |
| --- | --- |
| `Step`, `ACCEPT`, `REJECT`, `UNAVAILABLE`, `UNKNOWN`, `THROW`, `HOLD`, `holdThen(result)`, `runAfterReceipt(callback)` | Scripted answers: `Accepted`, `Rejected`, `Unavailable`, `Unknown`, a thrown `IllegalStateException`, a held send that returns `Accepted` once released (bounded by `HOLD_BOUND` = 60 s, a safety net so a forgotten release cannot hang the build; every test releases in `finally` and `reset()` releases too, so no test relies on it expiring), a held send that answers as `result` (for example `REJECT`) once released, or a callback run after the call is recorded, then `Accepted`. |
| `script(channel, steps...)` | Appends steps to the `SMS` or `EMAIL` queue, consumed one per call; an empty queue accepts. |
| `calls()`, `calls(dedupeKey)` | Every recorded `Call(channel, dedupeKey, recipient, subject, text)` — the keys of a capture file; `subject` is null for SMS. A resend repeats its key. |
| `awaitHeld(timeout)`, `release()` | Waits until a `HOLD` is reached; releases it and every later `HOLD` until `reset()`. |
| `reset()` | Clears calls and scripts, releases any held send and arms a fresh hold. |

The recorder and scripts are static, so they survive `TestApplication.restart()` and are shared by two processes on one schema; each test resets first. Values are synthetic. Unit-tested by [`ControlledNotificationProvidersTest`](ControlledNotificationProvidersTest.java.md).
