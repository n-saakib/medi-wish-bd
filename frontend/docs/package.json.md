# `package.json`

Source: [`../package.json`](../package.json)

## Purpose

This manifest defines the frontend package identity, supported runtime, dependency versions, and the small set of commands used for development and verification. Exact dependency pins make the current build reproducible; `package-lock.json` records the resolved graph.

## Runtime and dependencies

- The private package is `medi-wish-frontend` at version `0.1.0`.
- `engines` requires Node.js `>=24.15.0 <25`, matching the locked DOM test environment; `packageManager` records npm `12.2.3`.
- `allowScripts` denies the install scripts of `@parcel/watcher`, `@swc/core`, `fsevents` and `unrs-resolver`, by name; they ship prebuilt binaries, so no dependency install script needs to run.
- Runtime dependencies are Next.js `16.3.6`, React/React DOM `19.3.0` and `next-intl` `4.14.5`.
- Next.js `16.3.6` contains the vendor's September 22, 2026 security fix for the Node `ImageResponse` upstream issue; this app has no `next/og` use. [Vendor advisory](https://nextjs.org/blog/nextjs-security-update-september-22-2026).
- Development dependencies provide Next’s ESLint rules `16.3.6`, TypeScript and React/Node types, ESLint `10.10.0`, Vitest `5.0.1`, Playwright Test `1.63.0` for the browser specs on the installed Chrome and Edge (no bundled browsers are downloaded), and `intl-messageformat` `11.2.15` (the parser behind the catalog parity checks; already in the tree through `next-intl`), jsdom `30.1.1` as the DOM environment for mounted component tests only. The [jsdom v30.1.1 manifest](https://github.com/jsdom/jsdom/blob/v30.1.1/package.json) requires `^24.15.0` within Node 24; the package engine makes that toolchain floor explicit. jsdom includes the focus/blur fixes exercised by the interaction tests.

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
| `test:integration` | Runs only real-backend integration tests with Vitest's verbose reporter, so a CI log names every test. CI's `api-smoke` adds `--reporter=json --outputFile=test-results/smoke.json` (ignored, never uploaded) for its skipped-test guard. |
| `probe` | Runs the health CLI adapter. |
| `test:browser` | Runs the Playwright browser specs against the test API with Playwright's list reporter; see [`playwright.config.ts`](playwright.config.ts.md). CI does not use it: its `browser` job runs `node tools/browser-test.ts`, the private-output command ([page](tools/browser-test.ts.md)). |
| `verify` | Runs lint, typecheck, unit tests, and production build in sequence. |

## Use and verification

Use `npm ci` from `frontend/` for a clean lockfile installation, then `npm run verify` before handing off frontend changes. Set `MEDI_WISH_API_URL` only for integration tests or the health probe; it is not needed for the unit suite or build.
