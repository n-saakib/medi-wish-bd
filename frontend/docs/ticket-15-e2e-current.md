# Ticket 15 E2E coverage — current 2026-10-13

Executable acceptance tests and implementation on `ticket-15-product-images`, verified from base `7555e2d0654c9ade2edff9d44465553f565b3413` plus the Ticket 15 implementation changes. The current implementation is present. This record separates authored coverage, historical red baselines and executed acceptance. All implementation, review and acceptance gates passed. The user authorized the local commit on 2026-10-13; final ticket resolutions and revision are recorded in the worktree's local tracker evidence.

## Current implementation verification — 2026-10-13

- Backend `t15-backend.ps1 verify` passed **877 unit tests**, then **249 executed default integration cases** with one explicit compatibility-profile skip. The separate compatibility integration rerun passed **250 executed cases**, covering that skip, with no failures/errors/skips. See [final backend evidence](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-13-final-backend.md>).
- Final whole-tree frontend `npm run verify` after the recovery and owned-startup isolation corrections passed lint, type checking, **679 unit tests in 32 files** (80.42 seconds), and the Next.js 16.3.6 production build (15 pages), exit 0. Log: `.scratch/ticket15-implementation-20261012/final-frontend-verify-isolated-20261013.log`. See [frontend evidence](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-13-final-frontend.md>).
- Focused real Chrome/Edge image journeys passed **84 executions** (42 per browser), including actual large-body authentication renewal. Live frontend integration passed **10 tests in six files**; liveness/readiness both reported `up`. See [T5 integrated evidence](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-12-t5-verification.md>).
- Native Chrome/Edge optimizer resources passed **two executions**, with actual 16-request uncached bursts and correlated native working-set samples. SQL counts and worst-case decoder allocation passed their focused gates. See [native resource evidence](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-13-t7-resources.md>) and [query/decoder evidence](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-12-t7-resources.md>).
- Parent in-app browser completed the manual upload/reload/description/main/replacement/removal demonstration; actual HTTP checks verified retired URLs, customer refusal and anonymous optimizer behavior. Task-owned resources were released. The final-candidate repeat also passed every planned step, with exact cleanup and screenshot evidence. See [manual demonstration](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-13-manual-demo.md>).
- The first full cumulative browser run passed **554 cases and failed six**. The failures exposed a committed-upload/read-refresh UI recovery defect and lost-response fixture defects. The minimal production correction passed a mounted RED baseline followed by **20 GREEN mounted tests**; the coordinated focused browser rerun passed **six executions**. See [UI correction](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-13-ui-committed-read-retry.md>) and [fixture correction](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-13-recovery-fixture-correction.md>). The failed cumulative run remains historical evidence, not acceptance.
- Independent closing standards/spec reviews reported **zero actionable findings on both axes** for the corrected delta. See [closing review](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-13-closing-review.md>).
- Final **560/560 cumulative Chrome/Edge executions passed** (280 per browser; 346 earlier-feature + 214 image executions), with zero failures/skips, in 26.8 minutes. Separate **10/10 smoke** passed in 2.5 minutes. Fresh live integration **10/6** and healthy probes passed. Final-candidate manual repeat passed every planned step. See [final cumulative evidence](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-13-final-cumulative.md>). All Ticket 15 acceptance passed; the authorized local commit and final closure are recorded in the local ticket resolutions.

All dates in this current summary are Asia/Dhaka. Resources are scoped to run-owned roles, schemas and storage namespaces; other tickets' PostgreSQL resources were preserved; the verified task-owned cluster was stopped after cleanup and zero-client checks. The local commit is authorized; push, merge and deployment remain outside this delivery. Dated sections below retain the actual pre-implementation authoring history and do not describe the present implementation.

## Correction commit boundary — 2026-10-15

The pending review corrections add identity-wide upload serialization, multipart-body command provenance, focused failed-read recovery after image mutations, and an exact public-method security assertion. Their source and documentation changes are being finalized for integration with Tickets 12 and 16. The 2026-10-13 acceptance results above describe commit `0ffeb744c0e5888bf8d96026370faa40fb8ec38c`; they do not establish cumulative acceptance for these later corrections or for the combined tickets. No tests, builds, databases or browsers were run during this commit-finalization step. Fresh combined verification and its evidence remain the integration gate.

## Sources and accepted boundaries

Reviewed the full 1,074-line implementation plan, parent AC1–AC6, all eight child tickets, shared TESTING/WORKFLOW, specification, current execution amendments, historical image ADR and relevant page design/installed Next image docs. Planning sources live in the main checkout's ignored `.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/`; they were not copied or force-added during test authoring. The authorized implementation now uses local execution copies in this worktree; original main-checkout references remain read-only.

Tests follow D1–D13 and the user's 2026-10-10/11 amendments: local provider, backend multipart upload, PNG/JPEG only, at most 3,145,728 bytes and 4,096 pixels per side, eight images, optional trimmed alt text, accessible make-main action, server re-encoding, public attached images even on inactive Products, unchanged Product version/history and immediate object deletion with at most 60 seconds total HTTP caching. Removed/replaced ids cannot be reused. A currently rendered image can remain on an open page until it renders again. Public product pages/server rendering belong to Ticket 17. The older T2 recipe contained a stale 5 MiB constant; the local execution copy and implementation now use the accepted 3 MiB contract. No reorder/compaction image-version increment is invented: R3 alone explicitly requires version +1.

## Executable coverage

Ticket 71 merged the image specs into [`productImages.spec.ts`](tests/browser/productImages.spec.ts.md). API rules, races and storage faults are now backend tests, and component states are component tests.

| Case (`productImages.spec.ts`) | Tags (plus `@t15`) | Projects |
| --- | --- | --- |
| E2E-15-14, 17, 18, 19: upload, main, replace, describe, remove | `@t15-T7`, `@smoke`, `@cross-14-15` | both |
| E2E-15-15, 16: refused files and the exact size limit | `@t15-T5` | both |
| E2E-15-20, 21: keyboard; 375 and 1280 px | `@t15-T7` | both |
| E2E-15-23: role lost on an open page | `@t15-T6`, `@cross-08-15`, `@regression` | Chrome |
| E2E-15-24: expired token upload | `@t15-T6` | both |
| Pending commands; changes from another session | `@t15-T6` | Chrome |
| E2E-15-39: lost upload and replacement answers | `@t15-T6`, `@regression` | Chrome |
| E2E-15-09: optimizer allowlist | `@t15-T5`, `@security` | Chrome |
| E2E-15-25: removed or replaced image is `404` | `@t15-T5`, `@regression` | Chrome |

The fixture-free probes are in `tests/catalog.integration.test.ts`. Synthetic images come from [`imageFixtures.ts`](tests/browser/imageFixtures.ts.md), and each case makes its own category and Product.

## All eight children: current delivered work and closure

| Child | Delivered and verified work | Final acceptance/closure |
| --- | --- | --- |
| T1 contract/research | Done: frozen contracts, platform/config/source characterization, independent fixture integrity, accepted limits and deferred owners; evidence reconciled. | Done: parent integrated acceptance and local closure at `0ffeb744c0e5888bf8d96026370faa40fb8ec38c`. |
| T2 core/data | Done: rules, inspector, service, local adapter and metadata migration; core/adapter units, migration, compensation, concurrency, restart/isolation and final backend verification pass. | Done: parent integrated acceptance and local closure at `0ffeb744c0e5888bf8d96026370faa40fb8ec38c`. |
| T3 browser/client | Components/client/config/messages implemented; strict projections, Unicode trim, focus/retry and committed-upload/read-recovery mounted tests pass; manual demonstration completed. | Done: final 560/560 browser run and local resolution. |
| T4 API/adapters | Done: R1–R6 routes, authorization, strict parsing, errors, public headers/HEAD, body limits and mandatory settings; focused/API and final backend gates pass. | Done: parent integrated acceptance and local closure at `0ffeb744c0e5888bf8d96026370faa40fb8ec38c`. |
| T5 integration/contracts | Focused real journeys: 84 passes; live frontend integration: 10 passes and health up; corrected recovery browser checkpoint: six passes. | Done: final 560/560 cumulative browser run, fresh live integration 10/6 and local resolution. |
| T6 regression/security/recovery | Backend concurrency/regression, privacy/isolation and storage gates pass; actual browser response-loss fixtures corrected and focused rerun passes. | Done: final 560/560 cumulative recovery/security acceptance and local resolution. |
| T7 sanity/nonfunctional | SQL counts, worst-case decoder allocation and two native optimizer resource executions pass, including 16-request bursts. | Done: final cumulative accessibility/responsive acceptance, separate 10/10 smoke and local resolution. Final load acceptance remains Ticket 59. |
| T8 demonstrate/close | Manual demonstration and final backend lifecycle pass; independent closing reviews have no actionable findings; current evidence and mirrors updated. | Done: final cumulative/smoke/manual gates, documentation/status reconciliation, resolutions and user-authorized local commit `0ffeb744c0e5888bf8d96026370faa40fb8ec38c`. |
Hosted S3/pre-signed URLs, hosted isolation/CDN validation/orphan sweep remain Tickets 54/57; CSV storage/import/export remains Tickets 21/22/51; broader catalog freshness remains Ticket 20. These deferred capabilities are not fabricated or claimed by local adapter coverage.

The invalidated cumulative retry collided with Ticket 16 on port 18080 after preflight; task-owned resources were cleaned and the other process preserved. The final isolated run used API port 18115 and frontend port 3115, with readiness requiring the owned Java startup marker plus a live child. Two regressions and all 63 harness units passed. Final frontend verification passed 679 units, lint, types and build; the final 560/560 cumulative browser, 10/10 smoke and fresh live integration 10/6 passes supersede the collision snapshot. All eight children and the parent are closed locally at `0ffeb744c0e5888bf8d96026370faa40fb8ec38c`; see [final cumulative evidence](<../../.scratch/launch-reconciliation/ticket-drafts/15 - Upload and display Product images securely/evidence/2026-10-13-final-cumulative.md>). These are the recorded 2026-10-13 results, not a new review-loop execution.

## Historical initial authoring verification — 2026-10-11

Native Windows Node 24.18.0/npm 11.16.0, JDK 25 and PostgreSQL 18 UTF8 on 127.0.0.1:55433. `npm ci --offline --no-audit --no-fund` used the pinned graph with no dependency change. Linux Git reports CRLF files as modified because worktree metadata uses Windows paths; native Windows Git confirms only task paths changed. No global trust or worktree metadata was changed.

| Command/check | Actual result |
| --- | --- |
| `backend/mvnw.cmd -o -q package -DskipTests` | Passed; worktree-local jar built from the existing application. Backend unit/IT suites were not rerun because no backend source/build files changed. |
| `npm run verify` | Passed lint/types, 543 units/27 files and production build on the then-integrated tests. Initial draft type failures were corrected and retained in `verify.log`. |
| Final lint/types/all units | Passed lint/types and 570 units/28 files; covers later metadata/path/concurrency helper changes. `final-static.log`. |
| Independent helper checks | 19 fixture +21 storage/URL +46 harness units passed (86); 23 concurrency fixture units passed; no database needed. |
| Ticket 15 Chrome/Edge discovery | 112 project executions: 56 scenarios each in Chrome and Edge (API 16, UI 26, recovery 14). All 25 fixed planned IDs and 12 new recovery IDs are present; exactly one owning task tag per scenario; no skips, fixme or exclusive cases. `inventory-final.json`. |
| `browser.ps1 -Grep 'E2E-15-(03|09|14|25) '` | 8 expected failures, 0 skips. API uploads are refused because image routes are absent; both browser smoke paths time out waiting for the absent Images upload control. This establishes a real red baseline, not working acceptance. `red-baseline.json` / `browser-red.log`. Remaining image E2Es were not executed against the known pre-feature application. |
| `integration.ps1` | Existing 7 integration checks passed; all 3 new image probes failed on missing route/security contracts (unknown public GET/HEAD 401 instead of 404, anonymous multipart 403 instead of 401). Health probe reports liveness/readiness up. `integration-final-red.log`. |
| Cumulative browser baseline | Passed all 346 earlier-ticket Chrome/Edge checks with `--grep-invert @t15`, on the modified shared harness; 0 skips, 0 failures, 0 flaky retries, 12.6 minutes. `baseline.json` / `baseline-browser.log`. |
| Native Git/whitespace/documentation/resource audit | Passed: native Git shows task paths only; `git diff --check` and `git diff --cached --check` passed; all 12 source mirrors exist, are indexed and whitespace-clean. No listener on 18080/3100, no browser role/schema, and no storage namespace remains. `resources-final.log` / `resource-assert.json`. |

An initial PowerShell `ErrorActionPreference=Stop` probe wrapper aborted on Vitest stderr before teardown completed. Its exact task-owned role/storage namespace was verified idle and removed; the corrected wrapper completed and retained full failures/probe output. This task never stopped the existing PostgreSQL clusters. Runner warnings about `next start` with standalone output and locked dependency peer ranges are pre-existing, not image acceptance results.

Run logs, scripts, inventories and `source-manifest.json` (SHA-256 for all 12 test source files and the built existing application jar) live in main `.scratch/ticket15-e2e/`. Sources remain uncommitted. Full image acceptance, backend-only gates and manual UAT remain open until the feature exists.

## Independent coverage review and expansion — 2026-10-11

Three bounded sub-agents reviewed API, UI and recovery coverage against the full plan and all children. The integrated suite now discovers 70 scenarios on each browser (140 executions): API 19, UI 29, recovery 21 and resources 1. All 25 fixed plan IDs remain present with exactly one owning task tag and no skips, fixme or exclusive cases. The expansion adds 14 scenarios and strengthens existing validation, keyboard, persistence and catalog-independence checks.

The cross-Product race asserts the final one-row/one-object invariant; it does not force the losing transaction to enter compensation. The delete-failure cases require committed success and private orphan outcomes using real filesystem faults; production warning privacy and controlled adapter unit/IT gates remain separate. Resource requests settle fully before reporting, and network failures expose no exception or URL text. Native JDK 25 independently decodes all eight 1024 × 1020 resource fixtures: each input is 3,135,483 bytes and re-encoded output 3,136,623 bytes, both below 3,145,728.

Review-run evidence lives in main `.scratch/ticket15-e2e-review-20261011/`. Final results: lint/types, 570 units/28 files and production build passed; all 346 earlier-ticket Chrome/Edge checks passed (19.7 min; zero skipped, failed or flaky). Seven earlier live integration checks passed; three image probes and 14 selected image browser executions failed at the missing implementation boundary. Final spec lint/typecheck and discovery passed after the optimizer security refinement. The feature remains absent; authored cases and discovery do not establish passing image acceptance. Backend restart, decoder saturation, complete migration/upgrade/forward-compatibility, forced rollback/compensation, second-instance namespace and adapter confinement checks, native peak memory and manual UAT remain open.

| Review command/check | Final result |
| --- | --- |
| `verify.ps1` / `npm run verify` | Exit 0: lint, types, 570 units/28 files and production build. |
| Final spec ESLint and `npm run typecheck` | Exit 0 after all edits, including a reachable wrong-port optimizer listener with zero outbound connections required. |
| `inventory-final.ps1` / Playwright discovery | Exit 0: 70 scenarios per browser, 140 executions, all fixed IDs, exact task ownership and no skips/fixme/only. |
| `integration.ps1` | Exit 1: prior 7 passed; 3 image contract probes failed at missing routes/security; health up. |
| Selected image browser run | Exit 1: 14 failed at absent routes/UI, zero skips/flaky. Image-specific assertions behind those prerequisites were not reached; other 126 project executions were not rerun. |
| `browser.ps1 -Baseline` | Exit 0: all 346 earlier-ticket checks passed in 19.7 minutes; zero skips/failures/flaky/global errors. |
| JDK 25 resource fixture characterization | Exit 0: eight near-limit fixtures decode/re-encode below 3 MiB. |
| Final whitespace/mirror/resource audit | All 13 source mirrors indexed; whitespace clean; no ticket 15 listeners, browser roles/schemas or namespaces remain. An active Ticket 12 role/server on port 18012 was identified and preserved. |

The current harness stores browser objects under worktree-local `backend/target/test-object-storage`, rather than the older T2 recipe's `browser-object-storage`; every fixture binds the exact current namespace there. Teardown remains scoped to the namespace computed by setup. No exported storage helper abstraction was added in this E2E work. Future T2 changes must keep the harness and fixtures aligned. The selected red run preceded the final E2E-15-09 reachable-listener assertion; final lint/typecheck/discovery cover that refinement. Both source manifests are retained. Backend production sources/build files did not change; their unit/IT suites were not rerun.


## Five review and validation rounds — 2026-10-11

Completed the user's five requested rounds, each with separate review and validation/fix sub-agents. The later early-stop rule was two consecutive rounds with no findings; every round found accepted defects, so that condition did not trigger within the five rounds. The same branch/base revision applies, with uncommitted test and documentation edits. Production source, dependencies and ticket completion status were unchanged.

| Round | Validated corrections |
| --- | --- |
| 1 | Complete unsupported-format and corrupt-pixel fixtures; valid input exceeding the stored output limit; unexpired demoted bearer on every image route; actual JPEG optimizer decoding; explicit isolated database target guards; dialog visibility at dispatch; correct 401 retry accounting; real JPEG/empty-file UI and catalog-name fallback coverage. |
| 2 | Populated-Product invalid replacement preservation; JPEG decode and height boundaries; staff success correlation; actual revocation timing; recursive PostgreSQL waiter observation and verified locked rows; failed/held/late refresh reads, validation draft preservation and complete large-body replay checks. |
| 3 | Exact conflicting-upload winning bytes; PNG/JPEG removal and both replacement format directions; after-commit class-only warning privacy; full retained-file and JSON retry equality; replacement prechecks and immediate format/placeholder recovery; polite announcement semantics and middle-removal focus. |
| 4 | Independently decoded large optimizer resize/no-enlargement outputs and burst cache policy; exact competing replacement winning bytes, kept object and key set; completion-log barrier before exact warning count; stale-order render assertions before reload and retained-upload cleanup through same-document navigation. |
| 5 | Completion evidence for all upload/replay/error privacy requests; retained upload/replacement cleared even when the new choice fails prechecks; same-document late-response navigation; projection normalization matching Java ASCII trim, preserved NBSP/BOM and UTF-16 boundaries with real multipart/JSON cases. |

Rejected suggestions retained accepted scope: a client empty-file zero-request rule is not specified; role replacement already removes old roles; reorder/compaction version bumps are not required; write outages have no mandatory-warning rule; the actual ECS structure is nested; retirement replay precedence and immediate optimizer 404 are accepted. Backend compensation and manual memory gates were kept open.

Final discovery: **91 scenarios per browser, 182 Chrome/Edge executions** (API 23, UI 43, recovery 24, resource 1 per browser), up from 70 per browser at review start. All fixed E2E-15-01–25 and additional E2E-15-26–41 IDs remain present; exactly one owning T5/T6/T7 tag per scenario; no conditional skip, fixme or exclusive cases. All 13 test source/documentation pairs exist and are indexed. Discovery's list-mode skipped statuses are not executed-test outcomes.

The recursive blocker query was independently exercised against real native PostgreSQL 18: two queued same-row requests produced only one direct blocker but two recursive descendants; unrelated same-role and foreign-role waiters were excluded. Native JDK 25 characterized valid/corrupt fixtures, the input/output size boundary and Java text semantics. Pinned Sharp independently produced 640×638 for 1024×1020 at width 640 and preserved 1024×1020 at width 3840. Resource HTTP attempts settle and timing is captured before browser decoding; frontend peak working-set sampling still requires the actual feature.

Evidence and exact scripts/reports/logs: main `.scratch/ticket15-five-round-review-20261011/`, especially `review.md`, round1–5 API/UI/recovery reports, `audit.json`, `inventory.json`, source hashes and native characterization probes. Final check results are recorded below. Feature acceptance remains open because the image implementation is absent.

| Five-round verification command | Actual result |
| --- | --- |
| `verify.ps1` / `npm run verify` after round 3 | Passed lint, types, 589 units/28 files and production build. Initial full verification had a Vitest worker startup timeout after 503 passing tests; no assertion failure, build not reached. Repeat passed. |
| Round1/2 helper unit and static checks | Passed 123 then 128 helper units/4 files and lint/types. Round2 validator's WSL unit startup was blocked by missing rolldown platform binding before any tests ran; dependencies unchanged. |
| `final-static-units.ps1` after round 5 | Passed lint, TypeScript and all 600 units / 28 files; exit 0 (`final-static-units.log`). |
| `inventory.ps1` and `python3 audit.py` after round 5 | Passed: 91 scenarios per browser / 182 executions; all planned ids/tags; 13 indexed mirror pairs; whitespace clean; no exclusive or conditional cases. |
| `browser.ps1 -Baseline` | Passed all 346 earlier-ticket Chrome/Edge checks in 17.9 minutes; zero skipped, failed, flaky or global errors. `baseline-browser.log`, `baseline.json`. |
| Final fixture-free integration and selected image probes | Seven existing integration checks passed; three image probes failed on absent public/auth contracts, health up. Eight selected image browser executions failed at missing routes/security; zero skips/flaky/global errors. The other 174 image project executions remain unrun against the absent feature. Final built frontend/backend launch succeeded. `integration-final-red.log`, `browser-red-final.log`, `red-baseline.json`. |
| Final native Git and resource audit | Passed native Git status/diff/cached whitespace checks and scoped teardown audit: no 18080/3100 listeners, browser roles/schemas or worktree storage namespaces. Shared PostgreSQL 18 remains available; other-task processes were preserved. No commit, staging, push, merge or deployment performed. `final-git.log`, `resource-assert.json`. |

## Additional critical review cycle — 2026-10-11

Completed another five user-requested rounds on `ticket-15-product-images`, base `7555e2d0654c9ade2edff9d44465553f565b3413`, with three bounded reviewers and three separate validators per round. Review domains rotated between rounds. Every whole round found an accepted issue; the two-consecutive-clean-round early-stop condition did not trigger before the five-round maximum. No story/child completion or application implementation is claimed.

| Round | Validated corrections |
| --- | --- |
| 1 | Independent lossless PNG source/output pixel comparison; stale equal-empty/equal-subset order requests versus a successful truly-empty control; exact 3 MiB browser acceptance; computed field names and numbered modal names; UUID retirement across PNG/JPEG and Products; same-byte orphan adoption for append/replace; replay after reorder/alt edits returns and compares current metadata. |
| 2 | RGBA PNG transparency fixture and pixel checks; corrected responsive-image natural-dimension assumptions; native modal Tab boundaries allow browser chrome while rejecting background focus and requiring re-entry. |
| 3 | Null description clearing advances version exactly once and rejects the pre-clear draft; validation corrected a hidden-control counting defect introduced in the revised keyboard oracle. |
| 4 | Main-image border appears only on the first thumbnail and follows actual reorder, replacement, removal and reload. |
| 5 | JPEG bytes appended after EOI are removed independently of EXIF stripping; both JPEG outputs remain independently decodable. |

Fourteen pre-existing suite issues were corrected, plus the hidden-control oracle defect introduced during this cycle. A proposed metadata-equivalent replay gap was rejected because the existing PNG/JPEG case already exercises it. All changes stay within five test/fixture sources and their mirrors, the index and this record; production sources, dependencies, contracts and ticket statuses were unchanged. API and recovery validators found no additional issues in the later clean domain reviews.

Final discovery remains **101 scenarios per browser / 202 Chrome and Edge executions**: API 24, UI 44, recovery 32, resources 1. All original fixed IDs 01–25 and recovery IDs 26–41 remain; 42 covers four same-byte orphan cases and 43 current-metadata replay. Every scenario has exactly one owning T5/T6/T7 tag, no conditional skip/fixme/only, and all 13 source/mirror pairs remain indexed and whitespace-clean. Discovery is not executed feature acceptance.

Native browser/JDK probes characterize the actual test oracles independently: density-adjusted image dimensions, accessible names, native modal forward/backward traversal with browser chrome and CSS-hidden controls, RGB/RGBA pixels and alpha-flattening detection, main-border missing/stale/duplicate negative controls, and JPEG trailing payload decoding/re-encoding. The corrected modal oracle still rejects nonmodal background-focus behavior. Native JDK 25 and Chrome/Edge decode the JPEG trailing fixture as 8 × 6, and quality0.90 re-encoding removes its synthetic marker.

Evidence is in the main checkout's `.scratch/ticket15-critical-review-20261011/`: self-contained `review.md`, round1–5 review dispositions, initial byte snapshots, combined patch, audit/source hashes, exact scripts/logs/JSON and reproducible native oracle probes. Source changes remain uncommitted. No staging, commit, push, merge or deployment was performed.

| Current-cycle verification | Actual result |
| --- | --- |
| Initial `final-static-units.ps1` | Native lint/types and all 600 units / 28 files passed before edits. |
| Round 1 targeted spec lint / full types | Passed after integrated API/UI/recovery corrections. |
| Round 2 `final-static-units.ps1` | Native lint/types and all 601 units / 28 files passed. |
| Round 3 targeted spec/fixture lint / full types | Passed after null-clear and CSS visibility corrections. |
| Final `verify.ps1` / `npm run verify` | Exit 0: lint, TypeScript, all 601 units / 28 files and production build passed on all final test-source edits. |
| Final `inventory.ps1` / `audit.py` | Passed: 101 scenarios per project / 202 executions, original and new IDs/tags, 13 indexed mirrors and whitespace checks. |
| `browser.ps1 -Baseline` | Exit 0: all 346 earlier-ticket Chrome/Edge checks passed in 12.4 minutes, zero failures/skips/flaky/global errors. Application and shared harness sources stayed unchanged through the cycle. |
| `integration.ps1` | Exit 1: seven existing checks passed; three image probes failed at absent public/auth contracts (unknown public GET/HEAD 401 instead of 404; anonymous multipart 403 instead of 401). Health liveness/readiness up. These are expected red feature contracts, not environment blocks. |
| `browser.ps1 -Grep 'E2E-15-07 \|E2E-15-14 \|E2E-15-42 png append'` | Exit 1: six expected failures on Chrome/Edge at missing image routes/security or the absent upload control; zero skipped/flaky/global errors. New image assertions behind those prerequisites were not reached. The other 196 image project executions remain unrun against the absent feature. `browser-final-red.log` / `red-baseline.json`. |
| Final native Git/resource audit | Exit 0: branch/revision and tracked/cached whitespace checks passed; no 18080/3100 listeners, Java test processes, browser roles/schemas or worktree storage entries remain. Shared PostgreSQL 18 remains available. No unrelated process was stopped. `resources-final.log` / `resource-assert.json`. |

The image implementation remains absent. New image assertions behind missing prerequisites cannot yet establish runtime correctness. Full image acceptance, backend migration/upgrade, restart/forced compensation, decoder limits and isolation, SQL counts, worst-case/native peak memory and manual UAT retain the open gates described above. The independent oracle checks establish test expectations without simulating successful feature behavior.
