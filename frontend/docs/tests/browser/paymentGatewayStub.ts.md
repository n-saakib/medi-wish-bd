# `tests/browser/paymentGatewayStub.ts`

Source: [`../../../tests/browser/paymentGatewayStub.ts`](../../../tests/browser/paymentGatewayStub.ts)

Ticket 27's controlled SSLCommerz stand-in for the browser layers; not a spec. A Node `http` server (built-ins only, so `node tests/browser/paymentGatewayStub.ts <port>` runs it directly) that [`testApi.ts`](testApi.ts.md) starts as a child process on 3119 (moved by `MEDI_WISH_TEST_PORT_SHIFT`). The jar calls it instead of SSLCommerz; no real gateway is contacted.

- **Session init** `POST /gwprocess/v4/api.php`: records the decoded form and answers by the script. `SESSION` (default) gives `{status: "SUCCESS", sessionkey, GatewayPageURL}` on the stub origin (32 hex session key); `FAILED` gives `{status: "FAILED", failedreason}`; `HOLD` records the call, waits for a release (at most 30 s), then answers `SESSION`.
- **Gateway page** `GET /gateway/<sessionkey>`: a static page titled "Test payment gateway" showing the received amount (`#amount`) and currency (`#currency`), with no buttons; an unknown session is `404`.
- **Control:** `POST /__stub/script` (`{steps}` replaces the queue; an unknown step is refused and the old script kept), `POST /__stub/release`, `POST /__stub/reset` (clears calls, script and sessions, releases holds), `GET /__stub/calls` (`{calls, held}`). Other paths are `404`, a wrong method on a control route `405`.
- **Privacy:** the store password is never recorded, only `credentialMatches`; the expected value comes from `MEDI_WISH_STUB_STORE_PASSWORD`, never an argument. Nothing is logged.

Unit checks: [`tests/paymentGatewayStub.test.ts`](../paymentGatewayStub.test.ts.md). Written test-first on 2026-12-08.
