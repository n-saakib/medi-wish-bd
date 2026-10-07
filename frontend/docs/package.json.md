# `package.json`

Source: [`../package.json`](../package.json)

## Purpose

This manifest defines the frontend package identity, supported runtime, dependency versions, and the small set of commands used for development and verification. Exact dependency pins make the current build reproducible; `package-lock.json` records the resolved graph.

## Runtime and dependencies

- The private package is `medi-wish-frontend` at version `0.1.0`.
- `engines` requires Node.js `>=24.15.0 <25`, matching the locked DOM test environment; `packageManager` records npm `11.19.0`.
- Runtime dependencies are Next.js `16.3.6`, React/React DOM `19.3.0`, `next-intl` `4.14.5`, and `qrcode` `1.5.4` (MIT), which draws the authenticator setup QR code as SVG in the browser. Its browser build uses only its own encoder and SVG renderer; a search of its `lib/` for `fetch(`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `http`/`https`/`net`/`dns`/`tls`/`child_process` requires, `navigator.` and `process.env` found no network or telemetry code (only URLs in comments), and it has no install scripts. The otpauth URI therefore never leaves the page.
- Next.js `16.3.6` contains the vendor's September 22, 2026 security fix for the Node `ImageResponse` upstream issue; this app has no `next/og` use. [Vendor advisory](https://nextjs.org/blog/nextjs-security-update-september-22-2026).
- Development dependencies provide Next’s ESLint rules `16.3.6`, TypeScript and React/Node types, `@types/qrcode` `1.5.6`, ESLint `10.10.0`, Vitest `5.0.1`, Playwright Test `1.63.0` for the browser specs on the installed Chrome and Edge (no bundled browsers are downloaded), and jsdom `30.1.1` as the DOM environment for mounted component tests only. The [jsdom v30.1.1 manifest](https://github.com/jsdom/jsdom/blob/v30.1.1/package.json) requires `^24.15.0` within Node 24; the package engine makes that toolchain floor explicit. jsdom includes the focus/blur fixes exercised by the interaction tests.

The frontend uses the Next App Router with server components and request-scoped translations. No UI library, state library, payment client, or component-testing framework is present in this slice.

## Scripts

| Script | Purpose |
| --- | --- |
| `dev` | Starts Next development mode on `127.0.0.1`. |
| `build` | Creates the production Next build. |
| `start` | Serves the production build on `127.0.0.1`. |
| `lint` | Runs ESLint with zero warnings allowed. |
| `typecheck` | Runs strict TypeScript checking without emitting files. |
| `test` / `test:unit` | Runs the Vitest unit project. |
| `test:integration` | Runs only real-backend integration tests. |
| `probe` | Runs the health CLI adapter. |
| `test:browser` | Runs Playwright through the private-output launcher and writes safe console/artifact diagnostics; see [`tools/browser-test.ts`](tools/browser-test.ts.md) and [`playwright.config.ts`](playwright.config.ts.md). |
| `verify` | Runs lint, typecheck, unit tests, and production build in sequence. |

## Use and verification

Use `npm ci` from `frontend/` for a clean lockfile installation, then `npm run verify` before handing off frontend changes. Set `MEDI_WISH_API_URL` only for integration tests or the health probe; it is not needed for the unit suite or build.

## Integration evidence output

The `test:integration` script selects Vitest's verbose reporter so CI and the local acceptance harness can verify that the health, session, CLI and denied-path suites actually ran by their file names. The existing `npm run test:integration` command still runs the complete integration project; reporting changes no test selection or assertion.
