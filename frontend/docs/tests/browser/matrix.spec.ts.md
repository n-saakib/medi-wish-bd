# `tests/browser/matrix.spec.ts`

Source: [`../../../tests/browser/matrix.spec.ts`](../../../tests/browser/matrix.spec.ts)

## Purpose

This is the Ticket 03.02 T7 Chrome and Edge sanity and accessibility matrix.

## Viewports (320, 768 and 1280 px wide, 800 px high)

No style sheet breakpoint lies between 320 and 375 px, so there is no separate 375 px row.

On `/`, `/register`, `/account` and `/sign-in`, `expectAccessibleLayout` asserts that:

- nothing scrolls horizontally;
- every input has a label;
- from a freshly loaded page, Tab visits every visible link, enabled button and input in page order, each with a visible outline.

On `/sign-in` the spec also checks the Ticket 07 **Forgot?** link: it points to `/recover-access`, and Tab from the identifier field reaches it before the Password field. This was added test-first on 2026-12-06, so it fails until the link exists.

Only links that are both `aria-hidden="true"` and `tabindex="-1"` are left out of that walk: the shared product card's decorative image link, duplicated by the name link beside it, which appears on `/` once the homepage shows Offers (Ticket 18). Any other link with `tabindex="-1"` stays in the walk, so a real link taken out of the Tab order still fails.

`holdNext` holds one API request so the spec can observe, then lets it continue or fail as a network error:

- the `Creating account…` and `Signing in…` busy buttons;
- the `Checking your session…` status;
- the `Signing out…` busy button, whose logout then fails;
- the focused `Sign-out could not be completed.` alert, without horizontal scroll, and its `Try again` button busy as `Signing out…` while the retried logout is held.

It then checks that the retry signs out, and the wrong-password alert. Alerts are matched by text, because Next adds its own empty route-announcer alert to every page.

## DevTools protocol

This case is tagged `@chrome-only`. A CDP `Network` session observes the following. It attributes each request to its page's origin, because Chromium adds the `Origin` header after `requestWillBeSent`, and it also reads the status from `responseReceivedExtraInfo`, the only status event for a response that CORS then blocks:

- the API's `200` answer to the CORS preflight for `GET /api/user/me`;
- the `403` answer to `GET /api/auth/csrf` from the same frontend opened as `http://localhost:3100`, an origin the API does not allow. A real loopback server is used because Chrome's local-network rules block requests from a page Playwright fulfils, which never reach the API.

The spec prints the channel, browser version and every API response's status, method, path and encoded size (`size not reported` when Chromium sends no size, as for bodyless and blocked responses), as observations rather than limits.

Ticket 25 (added 2026-12-06): after `/`, the layout walk opens `/checkout` as a guest with an empty cart, expects the empty-cart heading and runs the same no-scroll, labels and Tab-order checks. Fails until the `/checkout` route exists. The filled form is not walked here (it would need a seeded Product, which this spec has no admin fixture for); its labels and Tab order are covered at 320 px and 1280 px by E2E-25-12.

Ticket 33 (added 2026-12-07): after the session restore on `/account`, the walk opens `/account/orders` for the newly registered Customer, expects the "No orders yet" empty state and runs the same no-scroll, labels and Tab-order checks at every width, then returns to `/account` before the sign-out steps. The `/account` walk picks up the new **My orders** link without an edit. Fails until the `/account/orders` route exists.

Ticket 30 (added 2026-12-08): after the `/checkout` empty state the walk opens `/track`, expects the h1 focused, clicks the page corner so focus returns to the body, and runs the same no-scroll, labels and Tab-order checks at every width. Fails until `/track` exists.

Fix (2026-12-21, Ticket 55): the Tab walk includes disclosure summaries (the settings page's **Change history**) and counts a radio group as one stop (its checked radio, else its first), as browsers do, and the settings page is walked once a cancellation cutoff radio is checked. Ticket 38's three cutoff radios had made the walk expect a stop on each.
