package bd.mediwish.build;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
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
    private static CiWorkflowPolicy.Inputs real() throws Exception {
        Path root = Path.of("..").toAbsolutePath().normalize();
        var packageJson = yaml(Files.readString(root.resolve("frontend/package.json")));
        return new CiWorkflowPolicy.Inputs(
                yaml(Files.readString(root.resolve(".github/workflows/ci.yml"))),
                yaml(Files.readString(root.resolve(".github/actions/test-db/action.yml"))),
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
        rejects(MASKING, action(twoSecrets("echo \"APP_AUTH_MFA_SECRET_KEY=$mfa\" >> \"$GITHUB_ENV\"\n        echo \"::add-mask::$mfa\"")));
    }
    @Test
    void secondSecretMaskMustPrecedeItsOtherUse() {
        rejects(MASKING, action(twoSecrets("psql -c \"SELECT '$mfa'\"\n        echo \"::add-mask::$mfa\"\n        echo \"APP_AUTH_MFA_SECRET_KEY=$mfa\" >> \"$GITHUB_ENV\"")));
    }
    @Test
    void separatelyMaskedSecretsAreAllowed() {
        assertThat(CiWorkflowPolicy.violations(MASKING, action(twoSecrets("echo \"::add-mask::$mfa\"\n        echo \"APP_AUTH_MFA_SECRET_KEY=$mfa\" >> \"$GITHUB_ENV\"")))).isEmpty();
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

    private static String twoSecrets(String mfaUse) {
        return ACTION.replace("password=$(openssl rand -base64 24)", "password=$(openssl rand -base64 24)\n        mfa=$(openssl rand -base64 32)")
                .replace("echo 'TEST_DB_HOST=127.0.0.1'", mfaUse + "\n        echo 'TEST_DB_HOST=127.0.0.1'");
    }
}
