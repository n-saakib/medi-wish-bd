# `package.json`

Source: [`../package.json`](../package.json)

## Purpose

This manifest defines the frontend package identity, supported runtime, dependency versions, and the small set of commands used for development and verification. Exact dependency pins make the current build reproducible; `package-lock.json` records the resolved graph.

## Runtime and dependencies

- The private package is `medi-wish-frontend` at version `0.1.0`.
- `engines` requires Node.js `>=26.15.1 <27`, the current long-term-support line, and `@types/node` `26.6.12` matches it; `packageManager` records npm `12.2.3`.
- `allowScripts` denies the install scripts of `@parcel/watcher`, `@swc/core` and `fsevents`, by name; they ship prebuilt binaries, so no dependency install script needs to run.
- Runtime dependencies are Next.js `16.5.3`, React/React DOM `19.3.1` and `next-intl` `4.17.4`.
- Deliberate holds by the seven-day release age, as of the 2026-12-24 lock resolution (take them at the next dependency update): `next-intl` `4.17.5` (published 2026-12-23, old enough from 2026-12-30), `@playwright/test` `1.66.1` (from 2026-12-25), `intl-messageformat` `12.2.2` (from 2026-12-26), and the transitive `typescript-eslint` `8.77.0` (published 2026-12-21, from 2026-12-28; `8.76.0` is locked).
- Next.js `16.5.3` is outside the range of every advisory that `npm audit` reported for `16.3.6` on 2026-12-24 (critical); see the [release notes](https://nextjs.org/blog/next-16-5).
- Development dependencies provide Next’s ESLint rules `16.5.3`, TypeScript `6.0.3` (`7` is held back because the locked `typescript-eslint` accepts only `<6.1.0`) and React/Node types, ESLint `10.17.0`, Vitest `5.1.2`, Playwright Test `1.66.0` for the browser specs on the installed Chrome and Edge (no bundled browsers are downloaded), and `intl-messageformat` `12.2.1` (the parser behind the catalog parity checks, the same copy that `use-intl` under `next-intl` runs; `13` is held back because `use-intl` `4.16.2` accepts only `^11.1.0 || ^12.0.0`), jsdom `31.3.0` as the DOM environment for mounted component tests only. The [jsdom v31.3.0 manifest](https://github.com/jsdom/jsdom/blob/v31.3.0/package.json) requires `>=26.0.0` within Node 26, which the package engine satisfies. jsdom includes the focus/blur fixes exercised by the interaction tests.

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
