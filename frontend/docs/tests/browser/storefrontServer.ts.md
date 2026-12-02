# `tests/browser/storefrontServer.ts`

Source: [`../../../tests/browser/storefrontServer.ts`](../../../tests/browser/storefrontServer.ts)

Shared browser-test helper, not a spec. `startStorefront(port, apiOrigin)` starts a second `next start` from the main run's production build on `127.0.0.1:port`, with `MEDI_WISH_SERVER_API_URL=apiOrigin` and `MEDI_WISH_SITE_URL` set to its own origin. It refuses a busy port, polls `GET /` for up to 60 s and fails at once, with the last 8 KiB of server output, if the child exits early. If the server never answers, it ends the process tree before rethrowing. The returned `stop` kills only the spawned process tree (`taskkill /T /F` on Windows, `SIGTERM` elsewhere) and waits until the port is free.

Used by [`storefrontOutage.spec.ts`](storefrontOutage.spec.ts.md) (Ticket 17, port 3116) and [`homeOffersOutage.spec.ts`](homeOffersOutage.spec.ts.md) (Ticket 18, port 3117).
