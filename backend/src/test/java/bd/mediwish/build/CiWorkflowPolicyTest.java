package bd.mediwish.build;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.function.UnaryOperator;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;

import static bd.mediwish.build.CiWorkflowPolicy.Rule.*;
import static org.assertj.core.api.Assertions.assertThat;

@Tag("regression")
class CiWorkflowPolicyTest {
    private static final String WORKFLOW = """
            on:
              pull_request:
              push:
                branches: [dev, test, main]
              workflow_dispatch:
            permissions: {contents: read}
            defaults: {run: {shell: bash}}
            env: {NODE_VERSION: '24.21.0'}
            jobs:
              backend: &job
                runs-on: ubuntu-24.04
                timeout-minutes: 30
                services:
                  postgres:
                    image: postgres:18.6@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
                    env: {POSTGRES_PASSWORD: ci-local-only}
                steps:
                  - uses: actions/checkout@aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
                    with: {persist-credentials: false}
                  - uses: actions/setup-node@aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
                    with: {cache: npm, cache-dependency-path: frontend/package-lock.json}
                  - run: ./mvnw -B verify
                  - uses: actions/upload-artifact@aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
                    if: failure()
                    with: {path: backend/target/surefire-reports, retention-days: 7}
              frontend: *job
              api-smoke:
                <<: *job
                needs: backend
              browser:
                <<: *job
                needs: backend
              migration-upgrade:
                <<: *job
                if: github.event_name == 'pull_request'
            """;
    private static final String ACTION = """
            runs:
              using: composite
              steps:
                - shell: bash
                  run: |
                    password=$(openssl rand -base64 24)
                    echo "::add-mask::$password"
                    echo "TEST_DB_PASSWORD=$password" >> "$GITHUB_ENV"
                    echo 'TEST_DB_HOST=127.0.0.1' >> "$GITHUB_ENV"
            """;
    private static final String POM = """
            <project><version>0.1.0-SNAPSHOT</version>
              <properties><fixture.version>1.0.0</fixture.version></properties>
              <dependencies><dependency><version>${fixture.version}</version></dependency></dependencies>
            </project>
            """;
    private static final String WRAPPER_PROPERTIES = "distributionSha256Sum=" + "a".repeat(64);
    private static final String DOCKER = "FROM node:24.21.0-bookworm-slim";
    private static final String ENGINES = ">=24.15.0 <25";

    private static Map<?, ?> yaml(String text) {
        var options = new LoaderOptions();
        options.setAllowDuplicateKeys(false);
        Object parsed = new Yaml(new SafeConstructor(options)).load(text);
        if (!(parsed instanceof Map<?, ?> result)) throw new IllegalArgumentException("YAML root must be a map");
        return result;
    }
    private static final Path ROOT = Path.of("..").toAbsolutePath().normalize();
    private static CiWorkflowPolicy.Inputs real() throws Exception {
        return real(UnaryOperator.identity(), UnaryOperator.identity());
    }
    private static CiWorkflowPolicy.Inputs real(UnaryOperator<String> workflow, UnaryOperator<String> action) throws Exception {
        Path root = ROOT;
        var packageJson = yaml(Files.readString(root.resolve("frontend/package.json")));
        return new CiWorkflowPolicy.Inputs(
                yaml(workflow.apply(Files.readString(root.resolve(".github/workflows/ci.yml")))),
                yaml(action.apply(Files.readString(root.resolve(".github/actions/test-db/action.yml")))),
                Files.readString(root.resolve("backend/pom.xml")),
                Files.readString(root.resolve("backend/.mvn/wrapper/maven-wrapper.properties")),
                Files.readString(root.resolve("docker/frontend.Dockerfile")),
                ((Map<?, ?>) packageJson.get("engines")).get("node").toString());
    }
    private static CiWorkflowPolicy.Inputs sample(String workflow, String action, String pom, String wrapper,
                                                 String docker, String engines) {
        return new CiWorkflowPolicy.Inputs(yaml(workflow), yaml(action), pom, wrapper, docker, engines);
    }
    private static CiWorkflowPolicy.Inputs workflow(String text) {
        return sample(text, ACTION, POM, WRAPPER_PROPERTIES, DOCKER, ENGINES);
    }
    private static CiWorkflowPolicy.Inputs action(String text) {
        return sample(WORKFLOW, text, POM, WRAPPER_PROPERTIES, DOCKER, ENGINES);
    }
    /** An edit of a real file that fails loudly when its target text is gone, so a mutation can never be a no-op. */
    private static UnaryOperator<String> replacing(String from, String to) {
        return text -> {
            assertThat(text).as("mutation target").contains(from);
            return text.replace(from, to);
        };
    }
    private static void rejectsWorkflow(CiWorkflowPolicy.Rule rule, UnaryOperator<String> edit) throws Exception {
        rejects(rule, real(edit, UnaryOperator.identity()));
    }
    private static void rejectsAction(CiWorkflowPolicy.Rule rule, UnaryOperator<String> edit) throws Exception {
        rejects(rule, real(UnaryOperator.identity(), edit));
    }
    private static void rejects(CiWorkflowPolicy.Rule rule, CiWorkflowPolicy.Inputs input) {
        assertThat(CiWorkflowPolicy.violations(rule, input)).as("broken %s policy", rule).isNotEmpty();
    }
    private static void acceptsReal(CiWorkflowPolicy.Rule rule) throws Exception {
        assertThat(CiWorkflowPolicy.violations(rule, real())).as("real %s policy", rule).isEmpty();
    }

    @Test
    void pullRequestTargetTriggerIsRejected() {
        rejects(TRIGGERS, workflow(WORKFLOW.replace("  pull_request:", "  pull_request_target:")));
    }

    @Test
    void writePermissionsAreRejected() {
        rejects(PERMISSIONS, workflow(WORKFLOW.replace("contents: read", "contents: write")));
    }

    @Test
    void scalarWriteAllJobPermissionsAreRejected() {
        rejects(PERMISSIONS, workflow(WORKFLOW.replace("runs-on: ubuntu-24.04", "permissions: write-all\n    runs-on: ubuntu-24.04")));
    }

    @Test
    void unpinnedActionIsRejected() {
        rejects(ACTION_PINS, workflow(WORKFLOW.replace("@" + "a".repeat(40), "@v4")));
    }

    @Test
    void latestRunnerIsRejected() {
        rejects(RUNNERS, workflow(WORKFLOW.replace("ubuntu-24.04", "ubuntu-latest")));
    }

    @Test
    void postgresImageWithoutDigestIsRejected() {
        rejects(IMAGES, workflow(WORKFLOW.replace("@sha256:" + "a".repeat(64), "")));
    }

    @Test
    void missingJobIsRejected() {
        rejects(JOBS, workflow(WORKFLOW.replace("  frontend:", "  renamed:")));
    }

    @Test
    void offlineMavenIsRejected() {
        rejects(COMMANDS, workflow(WORKFLOW.replace("./mvnw -B verify", "./mvnw -B -o verify")));
    }

    @Test
    void cachedTargetIsRejected() {
        rejects(PATHS, workflow(WORKFLOW.replace("frontend/package-lock.json", "backend/target")));
    }

    @Test
    void longArtifactRetentionIsRejected() {
        rejects(RETENTION, workflow(WORKFLOW.replace("retention-days: 7", "retention-days: 30")));
    }

    @Test
    void persistedCheckoutCredentialsAreRejected() {
        rejects(CHECKOUT, workflow(WORKFLOW.replace("persist-credentials: false", "persist-credentials: true")));
    }

    @Test
    void literalPasswordIsRejected() {
        rejects(CREDENTIALS, workflow(WORKFLOW.replace("ci-local-only", "synthetic-disallowed-password")));
    }

    @Test
    void dependencyVersionRangeIsRejected() {
        rejects(VERSIONS, sample(WORKFLOW, ACTION, POM.replace("${fixture.version}", "[1.0,2.0)"), WRAPPER_PROPERTIES, DOCKER, ENGINES));
    }

    @Test
    void missingWrapperChecksumIsRejected() {
        rejects(CiWorkflowPolicy.Rule.WRAPPER, sample(WORKFLOW, ACTION, POM, "distributionUrl=https://example.invalid/maven.zip", DOCKER, ENGINES));
    }

    @Test
    void nodeDockerDriftIsRejected() {
        rejects(NODE, workflow(WORKFLOW.replace("24.21.0", "24.15.0")));
    }

    @Test
    void unmaskedGeneratedPasswordIsRejected() {
        rejects(MASKING, action(ACTION.replace("echo \"::add-mask::$password\"", "")));
    }

    @Test
    void missingJobTimeoutIsRejected() {
        rejects(TIMEOUTS, workflow(WORKFLOW.replace("    timeout-minutes: 30", "")));
    }

    @Test
    @Tag("security")
    void repositorySecretReferenceIsRejected() {
        rejects(SECRET_REFERENCES, workflow(WORKFLOW.replace("NODE_VERSION:", "CI_PROOF: '${{ secrets.CI_PROOF }}', NODE_VERSION:")));
    }

    @Test
    @Tag("security")
    void eventTitleScriptInjectionIsRejected() {
        rejects(EVENT_INJECTION, workflow(WORKFLOW.replace("./mvnw -B verify", "echo ${{ github.event.pull_request.title }}")));
    }

    @Test
    @Tag("security")
    void remoteDatabaseHostIsRejected() {
        rejects(LOCAL_HOSTS, action(ACTION.replace("TEST_DB_HOST=127.0.0.1", "TEST_DB_HOST=db.example.invalid")));
    }

    @Test
    void triggersAcceptsRealFiles() throws Exception {
        acceptsReal(TRIGGERS);
    }

    @Test
    void permissionsAcceptsRealFiles() throws Exception {
        acceptsReal(PERMISSIONS);
    }

    @Test
    void actionpinsAcceptsRealFiles() throws Exception {
        acceptsReal(ACTION_PINS);
    }

    @Test
    void runnersAcceptsRealFiles() throws Exception {
        acceptsReal(RUNNERS);
    }

    @Test
    void imagesAcceptsRealFiles() throws Exception {
        acceptsReal(IMAGES);
    }

    @Test
    void jobsAcceptsRealFiles() throws Exception {
        acceptsReal(JOBS);
    }

    @Test
    void commandsAcceptsRealFiles() throws Exception {
        acceptsReal(COMMANDS);
    }

    @Test
    void pathsAcceptsRealFiles() throws Exception {
        acceptsReal(PATHS);
    }

    @Test
    void retentionAcceptsRealFiles() throws Exception {
        acceptsReal(RETENTION);
    }

    @Test
    void checkoutAcceptsRealFiles() throws Exception {
        acceptsReal(CHECKOUT);
    }

    @Test
    void credentialsAcceptsRealFiles() throws Exception {
        acceptsReal(CREDENTIALS);
    }

    @Test
    void versionsAcceptsRealFiles() throws Exception {
        acceptsReal(VERSIONS);
    }

    @Test
    void wrapperAcceptsRealFiles() throws Exception {
        acceptsReal(CiWorkflowPolicy.Rule.WRAPPER);
    }

    @Test
    void nodeAcceptsRealFiles() throws Exception {
        acceptsReal(NODE);
    }

    @Test
    void maskingAcceptsRealFiles() throws Exception {
        acceptsReal(MASKING);
    }

    @Test
    void timeoutsAcceptsRealFiles() throws Exception {
        acceptsReal(TIMEOUTS);
    }

    @Test
    @Tag("security")
    void secretreferencesAcceptsRealFiles() throws Exception {
        acceptsReal(SECRET_REFERENCES);
    }

    @Test
    @Tag("security")
    void eventinjectionAcceptsRealFiles() throws Exception {
        acceptsReal(EVENT_INJECTION);
    }

    @Test
    @Tag("security")
    void localhostsAcceptsRealFiles() throws Exception {
        acceptsReal(LOCAL_HOSTS);
    }

    @Test
    void timeoutOverCapIsRejected() {
        rejects(TIMEOUTS, workflow(WORKFLOW.replace("timeout-minutes: 30", "timeout-minutes: 361")));
    }
    @Test
    void timeoutAtGithubCeilingIsAllowed() {
        assertThat(CiWorkflowPolicy.violations(TIMEOUTS, workflow(WORKFLOW.replace("timeout-minutes: 30", "timeout-minutes: 360")))).isEmpty();
    }
    @Test
    void stepEnvOutsideAllowListIsRejected() {
        rejects(COMMANDS, workflow(WORKFLOW.replace("- run: ./mvnw -B verify", "- run: ./mvnw -B verify\n        env: {MEDI_WISH_TEST_PORT_SHIFT: '1'}")));
    }
    @Test
    void sweepStepEnvIsAllowed() {
        assertThat(CiWorkflowPolicy.violations(COMMANDS, workflow(WORKFLOW.replace("- run: ./mvnw -B verify",
                "- run: ./mvnw -B verify\n        env: {MEDI_WISH_TEST_CLOSURE_SWEEP: PT1S}")))).isEmpty();
    }

    @Test
    void databasePortAcceptsRealFiles() throws Exception {
        acceptsReal(DATABASE_PORT);
    }
    @Test
    void servicePortOffTestClusterIsRejected() throws Exception {
        rejectsWorkflow(DATABASE_PORT, replacing("'55432:5432'", "'5432:5432'"));
    }
    @Test
    void jobDatabasePortOffTestClusterIsRejected() throws Exception {
        rejectsWorkflow(DATABASE_PORT, replacing("TEST_DB_PORT: '55432'", "TEST_DB_PORT: '5432'"));
    }
    @Test
    void testDbPsqlOnDefaultPortIsRejected() throws Exception {
        rejectsAction(DATABASE_PORT, replacing("-p 55432", "-p 5432"));
    }

    @Test
    void testDbActionAcceptsRealFiles() throws Exception {
        acceptsReal(TEST_DB_ACTION);
    }
    @Test
    void testDbWithoutTrigramExtensionIsRejected() throws Exception {
        rejectsAction(TEST_DB_ACTION, replacing("CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public", "SELECT 1"));
    }
    @Test
    void ownRoleStepWithoutConditionIsRejected() throws Exception {
        rejectsAction(TEST_DB_ACTION, replacing("      if: inputs.own-role == 'true'\n", ""));
    }
    @Test
    void ownRoleDefaultOtherThanTrueIsRejected() throws Exception {
        rejectsAction(TEST_DB_ACTION, replacing("default: 'true'", "default: 'false'"));
    }
    @Test
    void ownRoleTrueForHarnessJobsIsRejected() throws Exception {
        rejectsWorkflow(TEST_DB_ACTION, replacing("own-role: 'false'", "own-role: 'true'"));
    }
    @Test
    void ownRoleFalseForBackendIsRejected() throws Exception {
        rejectsWorkflow(TEST_DB_ACTION, replacing("      - uses: ./.github/actions/test-db\n      - name: Unit and integration tests",
                "      - uses: ./.github/actions/test-db\n        with:\n          own-role: 'false'\n      - name: Unit and integration tests"));
    }

    @Test
    void migrationStartAcceptsRealFiles() throws Exception {
        acceptsReal(MIGRATION_START);
    }
    @Test
    void migrationStartWithoutApplicationEnvironmentIsRejected() throws Exception {
        rejectsWorkflow(MIGRATION_START, replacing("      APP_ENVIRONMENT: testing\n", ""));
    }
    @Test
    void migrationStartWithRemovedMfaKeyIsRejected() throws Exception {
        rejectsWorkflow(MIGRATION_START, replacing("      APP_ENVIRONMENT: testing\n", "      APP_ENVIRONMENT: testing\n      APP_AUTH_MFA_SECRET_KEY: unused\n"));
    }
    @Test
    void migrationStartThatServesWebIsRejected() throws Exception {
        rejectsWorkflow(MIGRATION_START, replacing("java -jar base/backend/target/medi-wish.jar --spring.main.web-application-type=none --spring.main.keep-alive=false",
                "java -jar base/backend/target/medi-wish.jar"));
    }

    @Test
    void migrationStartWithHeadJarFirstIsRejected() throws Exception {
        rejectsWorkflow(MIGRATION_START, replacing("java -jar base/backend/target/medi-wish.jar", "java -jar backend/target/medi-wish.jar"));
    }
    @Test
    void migrationStartWithBaseJarAfterHeadIsRejected() throws Exception {
        rejectsWorkflow(MIGRATION_START, replacing("run: java -jar backend/target/medi-wish.jar --spring.main.web-application-type=none --spring.main.keep-alive=false\n      - name: Repeat",
                "run: java -jar base/backend/target/medi-wish.jar --spring.main.web-application-type=none --spring.main.keep-alive=false\n      - name: Repeat"));
    }
    @Test
    void migrationStartWithoutBaseWorktreeIsRejected() throws Exception {
        rejectsWorkflow(MIGRATION_START, replacing("git worktree add --detach base \"$BASE_SHA\"", "git worktree add --detach base HEAD"));
    }
    @Test
    void migrationStartWithoutBasePackageIsRejected() throws Exception {
        rejectsWorkflow(MIGRATION_START, replacing("        working-directory: base/backend\n", "        working-directory: backend\n"));
    }

    @Test
    void conditionsAcceptRealFiles() throws Exception {
        acceptsReal(CONDITIONS);
    }
    @Test
    void disabledStepIsRejected() throws Exception {
        rejectsWorkflow(CONDITIONS, replacing("      - name: Lint, types, units and build\n", "      - name: Lint, types, units and build\n        if: false\n"));
    }
    @Test
    void disabledJobIsRejected() throws Exception {
        rejectsWorkflow(CONDITIONS, replacing("  frontend:\n", "  frontend:\n    if: false\n"));
    }
    @Test
    void migrationConditionOnAnotherJobIsRejected() throws Exception {
        rejectsWorkflow(CONDITIONS, replacing("  frontend:\n", "  frontend:\n    if: github.event_name == 'pull_request'\n"));
    }
    @Test
    void alwaysConditionOnAnUploadIsRejected() throws Exception {
        rejectsWorkflow(CONDITIONS, replacing("      - if: failure()\n        uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # v7.0.1\n        with:\n          name: backend-reports",
                "      - if: always()\n        uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # v7.0.1\n        with:\n          name: backend-reports"));
    }
    @Test
    void failureConditionOnABuildStepIsRejected() throws Exception {
        rejectsWorkflow(CONDITIONS, replacing("      - name: Browser closure sweep\n", "      - name: Browser closure sweep\n        if: failure()\n"));
    }
    @Test
    void conditionOnAnotherActionStepIsRejected() throws Exception {
        rejectsAction(CONDITIONS, replacing("    - name: Install pg_trgm\n", "    - name: Install pg_trgm\n      if: inputs.own-role == 'true'\n"));
    }

    /** Every rule checked against the inline fixture must pass the unmutated fixture, so each negative test fails for its own mutation. */
    @ParameterizedTest
    @EnumSource(value = CiWorkflowPolicy.Rule.class, mode = EnumSource.Mode.EXCLUDE,
            names = {"DATABASE_PORT", "TEST_DB_ACTION", "MIGRATION_START", "API_SMOKE", "BROWSER_COMMAND"})
    void unmutatedFixtureIsClean(CiWorkflowPolicy.Rule rule) {
        assertThat(CiWorkflowPolicy.violations(rule, workflow(WORKFLOW))).as("fixture %s policy", rule).isEmpty();
    }

    @Test
    void apiSmokeAcceptsRealFiles() throws Exception {
        acceptsReal(API_SMOKE);
    }
    @Test
    void smokeWithoutHarnessIsRejected() throws Exception {
        rejectsWorkflow(API_SMOKE, text -> {
            int start = text.indexOf(CiWorkflowPolicy.HARNESS_PREFIX);
            int end = text.indexOf(CiWorkflowPolicy.HARNESS_SUFFIX, start) + CiWorkflowPolicy.HARNESS_SUFFIX.length();
            assertThat(start).as("mutation target").isNotNegative();
            return text.substring(0, start) + "npm run test:integration" + text.substring(end);
        });
    }
    @Test
    void smokeHandStartedJarIsRejected() throws Exception {
        rejectsWorkflow(API_SMOKE, replacing("      - name: Fail on skipped integration tests",
                "      - name: Start API\n        run: java -jar backend/target/medi-wish.jar &\n      - name: Fail on skipped integration tests"));
    }
    @Test
    void smokeWithoutSkipGuardIsRejected() throws Exception {
        rejectsWorkflow(API_SMOKE, replacing("test-results/smoke.json', 'utf8')", "test-results/other.json', 'utf8')"));
    }
    @Test
    void smokeGuardAcceptingDemoNamesBroadlyIsRejected() throws Exception {
        rejectsWorkflow(API_SMOKE, replacing("[.]demo[.]integration[.]test[.]ts", "[.]integration[.]test[.]ts"));
    }
    @Test
    void smokeLogUploadIsRejected() throws Exception {
        rejectsWorkflow(API_SMOKE, replacing("      - name: Fail on skipped integration tests",
                "      - uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a\n        with: {name: smoke-log, path: smoke-backend.log}\n      - name: Fail on skipped integration tests"));
    }
    @Test
    void smokeWithoutDatabaseEnvironmentIsRejected() throws Exception {
        rejectsWorkflow(API_SMOKE, replacing("      TEST_DB_ADMIN: postgres\n", ""));
    }
    @Test
    void harnessLineMatchesDocumentedCommand() throws Exception {
        String documented = Files.readString(ROOT.resolve("frontend/docs/tests/browser/testApi.ts.md"));
        assertThat(documented).contains(CiWorkflowPolicy.HARNESS_PREFIX).contains(CiWorkflowPolicy.HARNESS_SUFFIX);
    }

    @Test
    void browserCommandAcceptsRealFiles() throws Exception {
        acceptsReal(BROWSER_COMMAND);
    }
    @Test
    void browserDirectPlaywrightIsRejected() throws Exception {
        rejectsWorkflow(BROWSER_COMMAND, replacing("run: node tools/browser-test.ts", "run: npm run test:browser"));
    }
    @Test
    void browserThirdDirectPlaywrightStepIsRejectedOnItsOwn() throws Exception {
        var input = real(replacing("      - name: Keep the default run's diagnostics\n",
                "      - name: Direct Playwright\n        working-directory: frontend\n        run: npx playwright test\n      - name: Keep the default run's diagnostics\n"),
                UnaryOperator.identity());
        assertThat(CiWorkflowPolicy.violations(BROWSER_COMMAND, input)).containsExactly("browser runs Playwright directly");
    }
    @Test
    void browserWithoutSweepRunIsRejected() throws Exception {
        rejectsWorkflow(BROWSER_COMMAND, replacing("          MEDI_WISH_TEST_CLOSURE_SWEEP: PT1S\n", "          MEDI_WISH_TEST_PORT_SHIFT: '1'\n"));
    }
    @Test
    void browserSweepWithGrepIsRejected() throws Exception {
        rejectsWorkflow(BROWSER_COMMAND, replacing("run: node tools/browser-test.ts\n      - if: failure()", "run: node tools/browser-test.ts --grep @t47-sweep\n      - if: failure()"));
    }
    @Test
    void browserWithoutDefaultDiagnosticsCopyIsRejected() throws Exception {
        rejectsWorkflow(BROWSER_COMMAND, replacing("cp playwright-output.log playwright-output-default.log", "true"));
    }
    @Test
    void browserUploadOfOnlyOneLogIsRejected() throws Exception {
        rejectsWorkflow(BROWSER_COMMAND, replacing("frontend/playwright-output*.log", "frontend/playwright-output.log"));
    }

    @Test
    void invertedMigrationConditionIsRejected() {
        rejects(JOBS, workflow(WORKFLOW.replace("github.event_name == 'pull_request'", "github.event_name != 'pull_request'")));
    }
    @Test
    void broaderMigrationConditionIsRejected() {
        rejects(JOBS, workflow(WORKFLOW.replace("github.event_name == 'pull_request'", "github.event_name == 'pull_request' || true")));
    }
    @Test
    void npmInstallIsRejected() {
        rejects(COMMANDS, workflow(WORKFLOW.replace("./mvnw -B verify", "npm install")));
    }
    @Test
    void continueOnErrorIsRejected() {
        rejects(COMMANDS, workflow(WORKFLOW.replace("- run: ./mvnw -B verify", "- run: ./mvnw -B verify\n        continue-on-error: true")));
    }
    @Test
    void ignoredFailuresAreRejected() {
        rejects(COMMANDS, workflow(WORKFLOW.replace("./mvnw -B verify", "npm run verify || true")));
    }
    @Test
    void projectSnapshotVersionIsAllowed() {
        assertThat(CiWorkflowPolicy.violations(VERSIONS, workflow(WORKFLOW))).isEmpty();
    }
    @Test
    void propertyResolvedDependencySnapshotIsRejected() {
        rejects(VERSIONS, sample(WORKFLOW, ACTION, POM.replace("1.0.0", "1.0.0-SNAPSHOT"), WRAPPER_PROPERTIES, DOCKER, ENGINES));
    }
    @Test
    void malformedWrapperChecksumIsRejected() {
        rejects(CiWorkflowPolicy.Rule.WRAPPER, sample(WORKFLOW, ACTION, POM, "distributionSha256Sum=bad", DOCKER, ENGINES));
    }
    @Test
    void nodeBelowSupportedEngineFloorIsRejected() {
        rejects(NODE, sample(WORKFLOW.replace("24.21.0", "24.14.0"), ACTION, POM, WRAPPER_PROPERTIES, "FROM node:24.14.0", ENGINES));
    }
    @Test
    void shellBashSuppliesPipefailForTee() {
        assertThat(CiWorkflowPolicy.violations(COMMANDS, workflow(WORKFLOW.replace("./mvnw -B verify", "npm run verify | tee output.log")))).isEmpty();
    }
    @Test
    void baseShaExpressionIsAllowed() {
        assertThat(CiWorkflowPolicy.violations(EVENT_INJECTION, workflow(WORKFLOW.replace("./mvnw -B verify", "echo ${{ github.event.pull_request.base.sha }}")))).isEmpty();
    }
    @Test
    void maskedSecretMustPrecedeExport() {
        rejects(MASKING, action(ACTION.replace("echo \"::add-mask::$password\"\n", "").replace("echo 'TEST_DB_HOST", "echo \"::add-mask::$password\"\n        echo 'TEST_DB_HOST")));
    }
    @Test
    @Tag("security")
    void numericPasswordLiteralIsRejected() {
        rejects(CREDENTIALS, workflow(WORKFLOW.replace("POSTGRES_PASSWORD: ci-local-only", "POSTGRES_PASSWORD: 123456")));
    }
    @Test
    @Tag("security")
    void compoundEventTitleExpressionIsRejected() {
        rejects(EVENT_INJECTION, workflow(WORKFLOW.replace("./mvnw -B verify", "echo ${{ github.event.pull_request.title || 'fallback' }}")));
    }
    @Test
    void secondSecretMaskMustPrecedeItsExport() {
        rejects(MASKING, action(twoSecrets("echo \"APP_AUTH_JWT_SECRET=$jwt\" >> \"$GITHUB_ENV\"\n        echo \"::add-mask::$jwt\"")));
    }
    @Test
    void secondSecretMaskMustPrecedeItsOtherUse() {
        rejects(MASKING, action(twoSecrets("psql -c \"SELECT '$jwt'\"\n        echo \"::add-mask::$jwt\"\n        echo \"APP_AUTH_JWT_SECRET=$jwt\" >> \"$GITHUB_ENV\"")));
    }
    @Test
    void separatelyMaskedSecretsAreAllowed() {
        assertThat(CiWorkflowPolicy.violations(MASKING, action(twoSecrets("echo \"::add-mask::$jwt\"\n        echo \"APP_AUTH_JWT_SECRET=$jwt\" >> \"$GITHUB_ENV\"")))).isEmpty();
    }
    @Test
    void exactPostgresClientPinsRequireHistoricalArchive() {
        String install = "echo 'deb https://apt.postgresql.org/pub/repos/apt noble-pgdg main'\n"
                + "apt-get install postgresql-client-18=18.6-1.pgdg24.04+2 libpq5=18.6-1.pgdg24.04+2";
        rejects(VERSIONS, workflow(WORKFLOW.replace("- run: ./mvnw -B verify", "- run: |\n          " + install.replace("\n", "\n          "))));
    }

    @Test
    void historicalArchiveAllowsExactPostgresClientPins() {
        String install = "echo 'deb https://apt-archive.postgresql.org/pub/repos/apt noble-pgdg-archive main'\n"
                + "apt-get install postgresql-client-18=18.6-1.pgdg24.04+2 libpq5=18.6-1.pgdg24.04+2";
        assertThat(CiWorkflowPolicy.violations(VERSIONS, workflow(WORKFLOW.replace("- run: ./mvnw -B verify",
                "- run: |\n          " + install.replace("\n", "\n          "))))).isEmpty();
    }

    private static String twoSecrets(String secondUse) {
        return ACTION.replace("password=$(openssl rand -base64 24)", "password=$(openssl rand -base64 24)\n        jwt=$(openssl rand -base64 32)")
                .replace("echo 'TEST_DB_HOST=127.0.0.1'", secondUse + "\n        echo 'TEST_DB_HOST=127.0.0.1'");
    }
}
