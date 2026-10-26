# `tests/browser/adminProfilesDemo.spec.ts`

Source: [source](../../../tests/browser/adminProfilesDemo.spec.ts).

## Purpose

E2E-13-DEMO (`@t13`, `@t13-demo`) is an opt-in seven-step reviewer journey. It skips unless MEDI_WISH_DEMO_DIR is an absolute artifact directory. Per-project unique run folders hold synthetic-only full-page screenshots and `steps.txt`, whose text contains only step numbers and PASS outcomes. Ordinary acceptance specs require no artifact directory.

1. Owner-created Customer fixture; Super Admin prefix search with contact-free summaries.
2. Complete Profile and three ordered Addresses, reload and exactly two subject PROFILE_VIEW rows.
3. Moderator, DeliveryPerson and Customer refuse both routes independently of target existence; anonymous requests require authentication.
4. Second Admin uses an independent cookie context; demotion removes its open profile, then fresh Moderator MFA sign-in receives the existing role-detail denial.
5. Closure-requested profile remains readable; deleting the live User yields not-found/empty search and preserves captured audit ids/actors with null subject ids.
6. Exact summary/detail/address key sets exclude unrelated or secret fields.
7. Whole-run API log contains no fixture values, searches, credentials, captured tokens or authenticator keys. Scans report only kind/surface on failure.

Authored in T5 and executed successfully in T8 on 2026-10-26 at 505299c plus working changes: Chrome and Edge both passed, exit 0, with seven PASS steps and seven synthetic screenshots each. Browser/API sessions and the extra context close in finally. Traces, videos and automatic screenshots stay disabled by the common configuration; only this explicit synthetic demo writes screenshots.

Alert locators are scoped to the application main region: Next's route announcer also has role alert and must not count as a feature error or denial. The first T5 gate exposed this locator ambiguity; the entire T5 gate passed after correction (16 passes on Chrome and Edge). The demo uses the same corrected scope; its explicit T8 execution passed in both projects.

Final runner/API logs: backend/target/t13-run/t13-final-demo-{browser,api}.log. Browser duration 1.0 minute, runner 86.04 seconds. Retained local ticket artifacts: evidence/demo-2026-10-26/chrome/run-RiMAqV and msedge/run-mQdyGJ. Root read both step logs and visually reviewed representative profile/not-found illustrations. Cleanup confirmed free task ports, no browser database resources, temporary storage or mail fixtures.
