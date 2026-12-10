# `tests/notificationFailuresSupport.test.ts`

Source: [`../../tests/notificationFailuresSupport.test.ts`](../../tests/notificationFailuresSupport.test.ts)

Unit checks of the contract helpers: item and body shape, the status and reason mapping, open pairs, ordering and drift cases, row text, copy, forbidden-text scan (SMS recipients excluded by default), microsecond instant normalising and request matchers. One test deliberately fails until the frontend adds the Ticket 52 strings to `messages/en.json` (tab, caption, empty, section, button, save and load failure, loading, status, reason, event and channel labels). 25 tests.

Also: `expectMessageResponse` tolerates only a cleared `XSRF-TOKEN` cookie (any other cookie fails). Added 2026-12-10.
