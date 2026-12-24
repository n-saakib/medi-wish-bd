# `backendTestsStayOn.test.ts`

Source: [`tests/backendTestsStayOn.test.ts`](../../tests/backendTestsStayOn.test.ts)

`CiWorkflowPolicyTest` runs inside Maven, so it cannot report a setting that stops Maven from running it or from failing the build. This one unit case runs outside Maven, in CI job `frontend` (`npm run verify`), and reads repository files only. It asserts that:

1. `backend/pom.xml` holds no setting that skips, ignores, reruns or deselects tests (a later legitimate `<exclude>` needs the pattern narrowed);
2. `backend/.mvn` holds only `wrapper`, so no `maven.config` or `jvm.config`;
3. `ci.yml` and the `test-db` action set no Maven or Java options;
4. no job has `defaults`, `continue-on-error` or an `if` other than the pull-request condition, and job `backend` is present with no `if` or `needs` at all (a skipped `backend` job skips the policy test);
5. the first backend test step is exactly the documented block, so renaming it means changing this file.

The job switches and the first step overlap the [CI policy](../../../backend/docs/src/test/java/bd/mediwish/build/CiWorkflowPolicy.java.md) on purpose: the policy reports them only while a Maven run still reaches it.
