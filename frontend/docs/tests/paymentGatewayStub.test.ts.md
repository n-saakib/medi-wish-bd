# Payment gateway stub unit tests

Source: [`../../tests/paymentGatewayStub.test.ts`](../../tests/paymentGatewayStub.test.ts)

Checks [`browser/paymentGatewayStub.ts`](browser/paymentGatewayStub.ts.md) on an ephemeral loopback port: the default `SESSION` answer and the recorded form; a wrong store password recorded only as `credentialMatches: false`; the gateway page with the received amount and currency and `404` for an unknown session; the script order and the `SESSION` fallback; refusal of an unknown step; two held calls recorded before release; the hold bound; `reset`; `404`/`405` elsewhere; and a child-process start on the given port with the password from the environment.

10 tests; run with `npx vitest run --project unit tests/paymentGatewayStub.test.ts`. Written test-first on 2026-12-08.
