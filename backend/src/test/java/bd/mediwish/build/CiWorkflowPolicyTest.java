package bd.mediwish.build;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import bd.mediwish.build.CiWorkflowPolicy.Rule;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.FieldSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;

import static bd.mediwish.build.CiWorkflowPolicy.Rule.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.SoftAssertions.assertSoftly;
import static org.junit.jupiter.params.provider.Arguments.arguments;

@Tag("regression") @Tag("security")
class CiWorkflowPolicyTest {
    private static final Path ROOT = Path.of("..").toAbsolutePath().normalize();
    private static final String WORKFLOW = ".github/workflows/ci.yml";
    private static final String ACTION = ".github/actions/test-db/action.yml";
    private static final String POM = "backend/pom.xml";
    private static final String WRAPPER_PROPERTIES = "backend/.mvn/wrapper/maven-wrapper.properties";
    private static final String DOCKERFILE = "docker/frontend.Dockerfile";
    private static final String BACKEND_DOCKERFILE = "docker/backend.Dockerfile";
    private static final String COMPOSE = "docker/compose.yaml";
    private static final String PACKAGE_JSON = "frontend/package.json";
    private static final String BROWSER_CONFIG = "frontend/playwright.config.ts";
    private static final String VITEST_CONFIG = "frontend/vitest.config.ts";
    private static final String SIGNALS_TEST = "backend/src/test/java/bd/mediwish/catalog/OperationalSignalsIT.java";
    private static final String RELEASE_WORKFLOW = ".github/workflows/release-images.yml";
    private static final String HOSTED_COMPOSE = "docker/compose.hosted.yaml";
    private static final String CADDYFILE = "docker/Caddyfile";
    private static final String HOSTED_ENV = "docker/hosted.env.example";
    private static final String HOSTED_SCRIPT = "docker/hosted.sh";

    /**
     * The Disabled annotation, short or qualified; DisabledIf and the other conditional forms and EnabledIf stay allowed.
     * To pass over comments, nothing after a slash or a star on its line counts, a real annotation there included.
     */
    private static final Pattern DISABLED_JAVA_TEST =
            Pattern.compile("(?m)^[^/*\\n]*@(?:org\\.junit\\.jupiter\\.api\\.)?Disabled\\b");
    /**
     * Skip, only, todo or fixme whose first argument is a string, a template, true or absent; skipIf(true), runIf(false);
     * the x-prefixed forms; a true skip-like option; an expected failure, {@code fails} only in an object that follows a
     * string (elsewhere it is table data); a retry count above zero. Conditional skips pass.
     */
    private static final Pattern SWITCHED_OFF_TS_TEST = Pattern.compile(
            "\\.(?:skip|only|todo|fixme)(?:\\.(?:each|for)\\b|(?:\\.\\w+)*\\s*\\(\\s*(?:['\"`]|true\\b|\\)))"
                    + "|\\.skipIf\\s*\\(\\s*true\\b|\\.runIf\\s*\\(\\s*false\\b|\\bx(?:it|test|describe)\\s*\\("
                    + "|\\b(?:skip|only|todo|fixme)\\s*:\\s*true\\b|\\.fails\\s*[.(]|['\"`]\\s*,\\s*\\{[^{}]*\\bfails\\s*:\\s*true\\b"
                    + "|\\btest(?:\\.describe)?\\.fail(?:\\.only)?\\s*\\(\\s*(?:['\"`]|true\\b|\\))"
                    + "|\\bretr(?:y|ies)\\s*:\\s*(?:\\{[^{}]*\\bcount\\s*:\\s*)?[1-9]");
    /** Holds test source in template literals: there, a match right after the word {@code test} is that text. */
    private static final Path FIXTURE_FILE = ROOT.resolve("frontend/tests/browserDiagnostics.test.ts");

    private record Found(Path file, String before, String report) {}

    @Test
    void realFilesSatisfyEveryRule() throws IOException {
        var inputs = inputs(realFiles());
        var broken = new EnumMap<Rule, List<String>>(Rule.class);
        for (var rule : Rule.values()) {
            var violations = CiWorkflowPolicy.violations(rule, inputs);
            if (!violations.isEmpty()) broken.put(rule, violations);
        }
        var npmrc = Files.readAllLines(ROOT.resolve("frontend/.npmrc"));
        assertSoftly(softly -> {
            softly.assertThat(broken).as("rules broken by the committed files").isEmpty();
            softly.assertThat(ROOT.resolve(".github/workflows").toFile().list()).as("workflow files")
                    .containsExactlyInAnyOrder("ci.yml", "release-images.yml");
            softly.assertThat(npmrc).as("frontend/.npmrc").containsExactly("save-exact=true", "engine-strict=true");
        });
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("brokenWorkflows")
    void brokenWorkflowIsRejected(String behavior, Rule rule, String file, String from, String to, String problem)
            throws IOException {
        var files = realFiles();
        assertThat(files.get(file)).as(behavior + ": edit target not found").contains(from);
        files.put(file, files.get(file).replace(from, to));
        assertThat(CiWorkflowPolicy.violations(rule, inputs(files))).as(behavior).contains(problem);
    }

    static Stream<Arguments> brokenWorkflows() {
        return Stream.of(
            arguments("untrusted trigger", TRIGGERS, WORKFLOW, "  pull_request:\n", "  pull_request:\n  pull_request_target:\n", "trigger"),
            arguments("write permission at the top level", PERMISSIONS, WORKFLOW, "contents: read", "contents: write", "permissions"),
            arguments("job declares its own permissions", PERMISSIONS, WORKFLOW,
                    "  frontend:\n", "  frontend:\n    permissions: read-all\n", "job permissions"),
            arguments("unpinned action", ACTION_PINS, WORKFLOW,
                    "actions/setup-node@", "actions/setup-node@v7 # ", "action pin SHA"),
            arguments("moving runner image", RUNNERS, WORKFLOW, "ubuntu-26.04", "ubuntu-latest", "runner ubuntu"),
            arguments("image without a digest", IMAGES, WORKFLOW, "@sha256:", " # sha256:", "postgres image digest"),
            arguments("service images differ between jobs", IMAGES, WORKFLOW,
                    "  frontend:\n",
                    "  frontend:\n    services: {postgres: {image: 'postgres:18.0@sha256:" + "0".repeat(64) + "'}}\n",
                    "postgres services differ"),
            arguments("required job missing", JOBS, WORKFLOW, "  frontend:\n", "  renamed:\n", "required jobs"),
            arguments("migration check never on pull requests", JOBS, WORKFLOW,
                    "if: github.event_name == 'pull_request'", "if: github.event_name != 'pull_request'", "migration condition"),
            arguments("compatibility run narrowed", COMMANDS, WORKFLOW,
                    "-Pcompatibility verify", "-Pcompatibility -DskipITs verify", "backend build steps differ from the documented ones"),
            arguments("compatibility class dropped", COMMANDS, WORKFLOW,
                    ",OperationalSignalsIT", "", "backend build steps differ from the documented ones"),
            arguments("compatibility class renamed inside its file", COMMANDS, SIGNALS_TEST,
                    "class OperationalSignalsIT", "class RenamedIT", "compatibility test class missing: " + SIGNALS_TEST),
            arguments("offline Maven", COMMANDS, WORKFLOW, "-DskipTests package", "-o -DskipTests package", "offline Maven"),
            arguments("npm install instead of npm ci", COMMANDS, WORKFLOW, "run: npm ci", "run: npm install", "npm install; use npm ci"),
            arguments("failure ignored with continue-on-error", COMMANDS, WORKFLOW,
                    "      - name: Compatibility profile\n",
                    "      - name: Compatibility profile\n        continue-on-error: true\n",
                    "continue-on-error"),
            arguments("failure ignored with || true", COMMANDS, WORKFLOW,
                    "run: npm run verify", "run: npm run verify || true", "ignored failure ||"),
            arguments("failure hidden by a pipe", COMMANDS, WORKFLOW,
                    "run: npm run verify", "run: npm run verify | tee verify.log", "ignored failure pipefail"),
            arguments("step environment outside the allow-list", COMMANDS, WORKFLOW,
                    "      - name: Unit and integration tests\n",
                    "      - name: Unit and integration tests\n        env: {MEDI_WISH_TEST_PORT_SHIFT: '1'}\n",
                    "step env outside allow-list: [MEDI_WISH_TEST_PORT_SHIFT]"),
            arguments("private browser files uploaded", PATHS, WORKFLOW,
                    "path: frontend/playwright-output*.log", "path: frontend/test-results", "cache/artifact target path"),
            arguments("diagnostics uploaded on success", PATHS, WORKFLOW,
                    "      - if: failure()\n        uses: actions/upload-artifact@",
                    "      - if: always()\n        uses: actions/upload-artifact@",
                    "artifact must be failure only"),
            arguments("artifact kept too long", RETENTION, WORKFLOW, "retention-days: 7", "retention-days: 30", "retention-days"),
            arguments("checkout keeps its credentials", CHECKOUT, WORKFLOW,
                    "persist-credentials: false", "persist-credentials: true", "persist-credentials"),
            arguments("literal password", CREDENTIALS, WORKFLOW,
                    "POSTGRES_PASSWORD: ci-local-only", "POSTGRES_PASSWORD: synthetic-disallowed-password", "literal password credential"),
            arguments("snapshot behind a property", VERSIONS, POM,
                    "</jobrunr.version>", "-SNAPSHOT</jobrunr.version>", "pom dependency version range or SNAPSHOT"),
            arguments("PostgreSQL client pinned to a build", VERSIONS, ACTION,
                    "-y postgresql-client-18;", "-y postgresql-client-18=18.7-0ubuntu0.26.04.1;",
                    "PostgreSQL client is pinned to a build or uses the PGDG archive"),
            arguments("inexact Java version", VERSIONS, WORKFLOW,
                    "JAVA_VERSION: '25.", "JAVA_VERSION: '25' # ", "JAVA_VERSION is not an exact Java 25 release"),
            arguments("setup ignores the pinned version", VERSIONS, WORKFLOW,
                    "node-version: '${{ env.NODE_VERSION }}'", "node-version: '24'", "setup-node does not use NODE_VERSION"),
            arguments("Maven wrapper without a checksum", WRAPPER, WRAPPER_PROPERTIES,
                    "distributionSha256Sum=", "checksum=", "wrapper SHA256 checksum"),
            arguments("Node differs from Docker", NODE, WORKFLOW,
                    "NODE_VERSION: '26.", "NODE_VERSION: '26.0.", "node frontend.Dockerfile"),
            arguments("Node back on an earlier major", NODE, WORKFLOW,
                    "NODE_VERSION: '26.", "NODE_VERSION: '24.", "node engines version"),
            arguments("Node below the engines range", NODE, PACKAGE_JSON,
                    "\"node\": \">=", "\"node\": \">=9", "node engines version"),
            arguments("service images differ from the reference copy", IMAGES, WORKFLOW,
                    "PG_IMAGE: postgres:18", "PG_IMAGE: postgres:18.0", "postgres image differs"),
            arguments("backend image differs from CI Java", VERSIONS, BACKEND_DOCKERFILE,
                    "eclipse-temurin:", "eclipse-temurin:9", "java backend.Dockerfile"),
            arguments("compose database differs from CI", IMAGES, COMPOSE,
                    "image: postgres:18.", "image: postgres:18.0.", "compose postgres image differs"),
            arguments("container npm differs from packageManager", NODE, DOCKERFILE,
                    "/npm/-/npm-", "/npm/-/npm-0", "npm frontend.Dockerfile"),
            arguments("container npm download without its checksum", NODE, DOCKERFILE,
                    "ADD --checksum=sha256:", "ADD --chmod=600 ", "npm frontend.Dockerfile"),
            arguments("CI npm differs from packageManager", VERSIONS, WORKFLOW,
                    "/npm/-/npm-", "/npm/-/npm-0", "frontend does not install the pinned npm"),
            arguments("CI npm download not checked", VERSIONS, WORKFLOW,
                    "| sha512sum -c -", "| cat", "frontend does not install the pinned npm"),
            arguments("unmasked secret", MASKING, ACTION, "        echo \"::add-mask::$password\"\n", "", "secret mask missing"),
            arguments("mask after export", MASKING, WORKFLOW,
                    "          echo \"::add-mask::$jwt\"\n          echo \"APP_AUTH_JWT_SECRET=$jwt\" >> \"$GITHUB_ENV\"\n",
                    "          echo \"APP_AUTH_JWT_SECRET=$jwt\" >> \"$GITHUB_ENV\"\n          echo \"::add-mask::$jwt\"\n",
                    "mask before use"),
            arguments("second secret used before its mask", MASKING, WORKFLOW,
                    "          jwt=\"$(openssl rand -base64 32)\"\n",
                    "          other=\"$(openssl rand -base64 8)\"\n          echo \"::add-mask::$other\"\n"
                            + "          jwt=\"$(openssl rand -base64 32)\"\n          psql -c \"SELECT '$jwt'\"\n",
                    "mask before secret use"),
            arguments("job without a time limit", TIMEOUTS, WORKFLOW, "    timeout-minutes: 360\n", "", "timeout-minutes"),
            arguments("repository secret reference", SECRET_REFERENCES, WORKFLOW,
                    "env:\n  JAVA_VERSION:",
                    "env:\n  CI_PROOF: ${{ format('{0}', secrets.CI_PROOF) }}\n  JAVA_VERSION:",
                    "secret reference"),
            arguments("expression inside a run script", EVENT_INJECTION, WORKFLOW,
                    "run: npm run verify",
                    "run: npm run verify ${{ format('{0}', github.event.pull_request.title) }}",
                    "expression in a run script"),
            arguments("remote database host", LOCAL_HOSTS, ACTION,
                    "TEST_DB_HOST=127.0.0.1", "TEST_DB_HOST=db.example.invalid", "non-local database host"),
            arguments("default database port", DATABASE_PORT, ACTION, "-p 55432", "-p 5432", "test-db default port 5432"),
            arguments("harness job gets a second role", TEST_DB_ACTION, WORKFLOW,
                    "own-role: 'false'", "own-role: 'true'", "own-role in api-smoke"),
            arguments("upgrade starts from the candidate", MIGRATION_START, WORKFLOW,
                    "java -jar base/backend/target/medi-wish.jar",
                    "java -jar backend/target/medi-wish.jar",
                    "migration starts are not the documented base, candidate, candidate lines"),
            arguments("base is not the pull request's base", MIGRATION_START, WORKFLOW,
                    "git worktree add --detach base \"$BASE_SHA\"",
                    "git worktree add --detach base HEAD",
                    "migration base worktree and package before the first start"),
            arguments("step skipped by a condition", CONDITIONS, WORKFLOW,
                    "      - name: Browser closure sweep\n",
                    "      - name: Browser closure sweep\n        if: failure()\n",
                    "step condition"),
            arguments("job skipped by a condition", CONDITIONS, WORKFLOW,
                    "  frontend:\n", "  frontend:\n    if: github.event_name == 'pull_request'\n", "job condition"),
            arguments("action step skipped by a condition", CONDITIONS, ACTION,
                    "    - name: Install pg_trgm\n",
                    "    - name: Install pg_trgm\n      if: inputs.own-role == 'true'\n",
                    "action step condition"),
            arguments("API tests without the harness", API_SMOKE, WORKFLOW,
                    "node --input-type=module -e", "npm run test:integration #", "api-smoke without the test API harness"),
            arguments("skip guard disabled", API_SMOKE, WORKFLOW,
                    "node -e \"const r", "true # node -e \"const r", "api-smoke skip guard differs or is missing after the harness"),
            arguments("API log uploaded", API_SMOKE, WORKFLOW,
                    "      - name: Fail on skipped integration tests\n",
                    "      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9\n"
                            + "        with: {name: api-log, path: frontend/playwright-output.log, retention-days: 7}\n"
                            + "      - name: Fail on skipped integration tests\n",
                    "api-smoke uploads a log"),
            arguments("Playwright called directly", BROWSER_COMMAND, WORKFLOW,
                    "      - name: Keep the default run's diagnostics\n",
                    "      - run: npm run test:browser\n        working-directory: frontend\n"
                            + "      - name: Keep the default run's diagnostics\n",
                    "browser runs Playwright directly"),
            arguments("closure sweep run dropped", BROWSER_COMMAND, WORKFLOW,
                    "MEDI_WISH_TEST_CLOSURE_SWEEP: PT1S", "MEDI_WISH_TEST_PORT_SHIFT: '1'", "browser default and sweep runs"),
            arguments("browser run narrowed", BROWSER_COMMAND, WORKFLOW,
                    "run: node tools/browser-test.ts\n      - if: failure()",
                    "run: node tools/browser-test.ts --grep @t47-sweep\n      - if: failure()",
                    "browser command differs from node tools/browser-test.ts"),
            arguments("browser recording on", BROWSER_COMMAND, BROWSER_CONFIG, "trace: 'off'", "trace: 'on'", "browser config trace"),
            arguments("Edge dropped", BROWSER_COMMAND, BROWSER_CONFIG, "channel: 'msedge'", "channel: 'chrome'", "browser config channel"),
            arguments("failures retried away", BROWSER_COMMAND, BROWSER_CONFIG,
                    "forbidOnly: true,", "forbidOnly: true, retries: 2,", "browser config retries"),
            arguments("test setting in the workflow environment", COMMANDS, WORKFLOW,
                    "env:\n  JAVA_VERSION:",
                    "env:\n  MEDI_WISH_TEST_CLOSURE_SWEEP: PT1S\n  JAVA_VERSION:",
                    "workflow env outside allow-list: [MEDI_WISH_TEST_CLOSURE_SWEEP]"),
            arguments("frontend verify script gutted", COMMANDS, PACKAGE_JSON,
                    "\"verify\": \"npm run lint && npm run typecheck && npm run test:unit && npm run build\"",
                    "\"verify\": \"npm run build\"",
                    "package.json verify script"),
            arguments("npm version not asserted", VERSIONS, WORKFLOW,
                    "packageManager.slice(4)\")\"",
                    "packageManager.slice(4)\")\" || echo differs",
                    "frontend does not assert the npm version"),
            arguments("harness ignores a failing command", API_SMOKE, WORKFLOW,
                    "&& npm run probe'", "; npm run probe'", "harness line differs from the documented command"),
            arguments("integration test plugin dropped", VERSIONS, POM,
                    "<artifactId>maven-failsafe-plugin<", "<artifactId>maven-surefire-plugin<", "pom lacks the failsafe plugin"),
            arguments("test setting written for later steps", COMMANDS, WORKFLOW,
                    "run: npm run verify",
                    "run: npm run verify && echo MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S >> $GITHUB_ENV",
                    "unlisted name written to GITHUB_ENV: [MEDI_WISH_TEST_CLOSURE_SWEEP]"),
            arguments("vitest set to pass with no tests", COMMANDS, VITEST_CONFIG,
                    "fileParallelism: false", "fileParallelism: false, passWithNoTests: true", "vitest config selects or retries tests"),
            arguments("browser specs ignored", BROWSER_COMMAND, BROWSER_CONFIG,
                    "forbidOnly: true,", "forbidOnly: true, testIgnore: '**/cart*',", "browser config selects tests"),
            arguments("dependency version range", VERSIONS, PACKAGE_JSON,
                    "\"next\": \"", "\"next\": \"^", "package.json dependency range"),
            arguments("failure reports not uploaded", PATHS, WORKFLOW,
                    "            backend/target/failsafe-reports/\n", "", "backend failure upload missing"),
            arguments("custom shell ignores the script", COMMANDS, WORKFLOW,
                    "      - name: Compatibility profile\n",
                    "      - name: Compatibility profile\n        shell: 'true {0}'\n",
                    "custom step shell"),
            arguments("job waits for the pull-request job", JOBS, WORKFLOW,
                    "  frontend:\n", "  frontend:\n    needs: [migration-upgrade]\n", "frontend job dependency"),
            arguments("upload from outside the checkout", PATHS, WORKFLOW,
                    "path: frontend/playwright-output*.log", "path: ~/.m2/settings.xml", "cache/artifact target path"),
            // Ticket 57 U-57-02 to U-57-06 and U-57-14: the release workflow.
            arguments("release also runs on a push", RELEASE, RELEASE_WORKFLOW,
                    "  workflow_dispatch:\n", "  push:\n  workflow_dispatch:\n", "release trigger"),
            arguments("release may write the repository", RELEASE, RELEASE_WORKFLOW,
                    "contents: read", "contents: write", "release permissions"),
            arguments("unpinned action in the release", RELEASE, RELEASE_WORKFLOW,
                    "actions/setup-java@", "actions/setup-java@v6 # ", "action pin SHA"),
            arguments("publish even after a failed check", RELEASE, RELEASE_WORKFLOW,
                    "- name: Publish\n", "- name: Publish\n        if: failure()\n", "release step condition"),
            arguments("push before the proof", RELEASE, RELEASE_WORKFLOW,
                    "gh run list", "docker push \"$IMAGES/backend:$GITHUB_SHA\"; gh run list", "push before the proof"),
            arguments("images tagged latest", RELEASE, RELEASE_WORKFLOW,
                    ":$GITHUB_SHA", ":latest", "image tag is not the commit SHA"),
            arguments("release without the CI check", RELEASE, RELEASE_WORKFLOW,
                    "gh run list", "gh run view", "CI check before the first build"),
            // Ticket 57 U-57-07 to U-57-10 and U-57-15: the hosted stack and its script.
            arguments("backend published on every address", HOSTED, HOSTED_COMPOSE,
                    "127.0.0.1:18080:8080", "18080:8080", "hosted published ports"),
            arguments("hosted database differs from CI", HOSTED, HOSTED_COMPOSE,
                    "image: postgres:18.", "image: postgres:18.0.", "hosted postgres image differs"),
            arguments("literal password in the hosted stack", HOSTED, HOSTED_COMPOSE,
                    "POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?}", "POSTGRES_PASSWORD: synthetic-disallowed-password",
                    "literal password credential"),
            arguments("password with a default in the hosted stack", HOSTED, HOSTED_COMPOSE,
                    " DB_PASSWORD: ${DB_PASSWORD:?}", " DB_PASSWORD: ${DB_PASSWORD:-synthetic}",
                    "hosted default value"),
            arguments("required setting missing from the example", HOSTED, HOSTED_ENV,
                    "APP_AUTH_JWT_SECRET=", "# ", "hosted.env.example names differ from the required ones"),
            arguments("hosted script traces its commands", HOSTED, HOSTED_SCRIPT,
                    "set -Eeuo pipefail", "set -Eeuo pipefail\nset -x", "hosted.sh uses set -x"));
    }

    /** A renamed or deleted class would drop out of the compatibility run without failing it; a move must be noticed too. */
    @ParameterizedTest
    @FieldSource("bd.mediwish.build.CiWorkflowPolicy#COMPATIBILITY_TESTS")
    void aMissingCompatibilityClassIsRejected(String file) throws IOException {
        var files = realFiles();
        assertThat(files.remove(file)).as("class file not found").isNotNull();
        assertThat(CiWorkflowPolicy.violations(COMMANDS, inputs(files)))
                .containsExactly("compatibility test class missing: " + file);
    }

    @Test
    void noTestIsSwitchedOff() throws IOException {
        var backend = sources("backend/src/test/java", ".java");
        assertThat(backend).as("backend test sources").isNotEmpty();
        assertThat("@" + "Disabled").containsPattern(DISABLED_JAVA_TEST);
        var found = find(backend, DISABLED_JAVA_TEST);
        found.addAll(find(sources("frontend/tests", ".ts", ".tsx"), SWITCHED_OFF_TS_TEST));
        var fixtures = found.stream()
                .filter(match -> match.file().equals(FIXTURE_FILE) && match.before().matches("(?s).*\\btest"))
                .toList();
        assertThat(fixtures).as("test source held as text in browserDiagnostics.test.ts").isNotEmpty();
        assertThat(found.stream().filter(match -> !fixtures.contains(match)).map(Found::report))
                .as("switched-off tests").isEmpty();
    }

    private static List<Path> sources(String folder, String... endings) throws IOException {
        try (var paths = Files.walk(ROOT.resolve(folder))) {
            return paths.filter(path -> Stream.of(endings).anyMatch(path.toString()::endsWith)).sorted().toList();
        }
    }

    /** Matches the whole text of each file, so a call split over lines is seen. */
    private static List<Found> find(List<Path> files, Pattern pattern) throws IOException {
        var found = new ArrayList<Found>();
        for (Path file : files) {
            String text = Files.readString(file);
            var match = pattern.matcher(text);
            while (match.find()) {
                String before = text.substring(0, match.start());
                int line = (int) before.chars().filter(character -> character == '\n').count();
                found.add(new Found(file, before, ROOT.relativize(file).toString().replace('\\', '/') + ":" + (line + 1)
                        + ": " + text.lines().toList().get(line).trim()));
            }
        }
        return found;
    }

    private static Map<String, String> realFiles() throws IOException {
        var files = new HashMap<String, String>();
        for (String file : List.of(WORKFLOW, ACTION, POM, WRAPPER_PROPERTIES, DOCKERFILE, PACKAGE_JSON,
                BROWSER_CONFIG, VITEST_CONFIG, BACKEND_DOCKERFILE, COMPOSE, RELEASE_WORKFLOW, HOSTED_COMPOSE, CADDYFILE,
                HOSTED_ENV, HOSTED_SCRIPT)) {
            files.put(file, Files.readString(ROOT.resolve(file)));
        }
        for (String file : CiWorkflowPolicy.COMPATIBILITY_TESTS) {
            if (Files.exists(ROOT.resolve(file))) files.put(file, Files.readString(ROOT.resolve(file)));
        }
        return files;
    }

    private static CiWorkflowPolicy.Inputs inputs(Map<String, String> files) {
        return new CiWorkflowPolicy.Inputs(yaml(files.get(WORKFLOW)), yaml(files.get(ACTION)), files.get(POM),
                files.get(WRAPPER_PROPERTIES), files.get(DOCKERFILE), yaml(files.get(PACKAGE_JSON)),
                files.get(BROWSER_CONFIG), files.get(VITEST_CONFIG), files, files.get(BACKEND_DOCKERFILE),
                yaml(files.get(COMPOSE)), yaml(files.get(RELEASE_WORKFLOW)), yaml(files.get(HOSTED_COMPOSE)),
                files.get(CADDYFILE), files.get(HOSTED_ENV), files.get(HOSTED_SCRIPT));
    }

    private static Map<?, ?> yaml(String text) {
        var options = new LoaderOptions();
        options.setAllowDuplicateKeys(false);
        Object parsed = new Yaml(new SafeConstructor(options)).load(text);
        if (!(parsed instanceof Map<?, ?> result)) throw new IllegalArgumentException("YAML root must be a map");
        return result;
    }
}
