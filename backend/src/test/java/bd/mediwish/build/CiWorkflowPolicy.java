package bd.mediwish.build;

import java.io.StringReader;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.function.Consumer;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.xpath.XPathConstants;
import javax.xml.xpath.XPathFactory;
import org.xml.sax.InputSource;

/** Test-only policy over parsed CI inputs; never executes workflow commands. */
final class CiWorkflowPolicy {
    enum Rule {
        TRIGGERS, PERMISSIONS, ACTION_PINS, RUNNERS, IMAGES, JOBS, COMMANDS, PATHS,
        RETENTION, CHECKOUT, CREDENTIALS, VERSIONS, WRAPPER, NODE, MASKING,
        TIMEOUTS, SECRET_REFERENCES, EVENT_INJECTION, LOCAL_HOSTS,
        DATABASE_PORT, TEST_DB_ACTION, MIGRATION_START, API_SMOKE, BROWSER_COMMAND, CONDITIONS, RELEASE, HOSTED
    }
    record Inputs(Map<?, ?> workflow, Map<?, ?> action, String pom, String wrapper, String docker,
                  Map<?, ?> packageJson, String browserConfig, String vitestConfig,
                  Map<String, String> compatibilityTests, String backendDocker, Map<?, ?> compose,
                  Map<?, ?> release, Map<?, ?> hostedCompose, String caddyfile, String hostedEnv,
                  String hostedScript) {}

    /** The rules of {@code ci.yml} that the release workflow must pass too. */
    private static final List<Rule> RELEASE_SHARED_RULES = List.of(Rule.ACTION_PINS, Rule.RUNNERS, Rule.CHECKOUT,
            Rule.TIMEOUTS, Rule.SECRET_REFERENCES, Rule.EVENT_INJECTION, Rule.CREDENTIALS, Rule.VERSIONS);
    /** What the step must hold that looks for a passed CI push run of the very commit being released. */
    private static final List<String> RELEASE_CI_CHECK = List.of(
            "gh run list", "--workflow ci.yml", "--event push", "--commit \"$GITHUB_SHA\"", "--status success");
    private static final String OWN_IMAGES = "ghcr.io/n-saakib/medi-wish-bd/";
    private static final List<String> CADDY_PORTS =
            List.of("${MEDI_WISH_HTTP_PORT:-80}:80", "${MEDI_WISH_HTTPS_PORT:-443}:443");
    /** A compose value that must be set; the names the script sets itself are not operator settings. */
    private static final Pattern REQUIRED_IN_COMPOSE = Pattern.compile("\\$\\{(\\w+):\\?}");
    private static final Pattern REQUIRED_IN_CADDYFILE = Pattern.compile("\\{\\$(\\w+)}");
    private static final Set<String> SCRIPT_SET_NAMES = Set.of("MEDI_WISH_SHA", "MEDI_WISH_STATE");

    /** GitHub's per-job ceiling; the accepted suites are too long for a tighter fixed cap. */
    private static final int TIMEOUT_CAP_MINUTES = 360;
    /** The cluster port every database service, psql and TEST_DB_PORT uses (testApi.ts accepts only 55432 or 55433). */
    private static final String TEST_DB_PORT = "55432";
    private static final Set<String> WORKFLOW_ENV_ALLOW_LIST = Set.of("JAVA_VERSION", "NODE_VERSION", "PG_IMAGE");
    private static final Set<String> JOB_ENV_ALLOW_LIST = Set.of(
            "TEST_DB_HOST", "TEST_DB_PORT", "TEST_DB_ADMIN", "PGPASSWORD", "PSQL", "BASE_SHA", "APP_ENVIRONMENT");
    /** The only step env key a workflow step may set: the browser closure-sweep opt-in. */
    private static final Set<String> STEP_ENV_ALLOW_LIST = Set.of("MEDI_WISH_TEST_CLOSURE_SWEEP");
    /** The names a step may write to GITHUB_ENV: no test setting or npm_config_* for later steps. */
    private static final String GITHUB_ENV_ALLOW_LIST = "(?:TEST_)?DB_[A-Z]+|APP_AUTH_JWT_SECRET";
    /** The classes the compatibility run names: Maven stays green while one of them exists, so each must be there. */
    static final List<String> COMPATIBILITY_TESTS = List.of(
            "backend/src/test/java/bd/mediwish/compatibility/DependencyCompatibilityIT.java",
            "backend/src/test/java/bd/mediwish/catalog/OperationalSignalsIT.java");
    /** Per job, in step order: the Maven and verify commands and the upload of the jar the last build made. */
    private static final Map<String, List<String>> BUILD_STEPS = Map.of(
            "backend", List.of("backend$ ./mvnw -B -ntp verify", "backend$ ./mvnw -B -ntp -Pcompatibility verify"
                            + " -Dtest=NoUnitTests -Dsurefire.failIfNoSpecifiedTests=false"
                            + " -Dit.test=DependencyCompatibilityIT,OperationalSignalsIT",
                    "backend$ ./mvnw -B -ntp -DskipTests package", "upload backend/target/medi-wish.jar"),
            "frontend", List.of("frontend$ npm run verify"));
    /** Every package.json script the pinned CI commands call. */
    private static final Map<String, String> SCRIPTS = Map.of(
            "verify", "npm run lint && npm run typecheck && npm run test:unit && npm run build",
            "lint", "eslint . --max-warnings 0",
            "typecheck", "tsc --noEmit",
            "test:unit", "vitest run --project unit",
            "test:integration", "vitest run --project integration --reporter=verbose",
            "build", "next build",
            "probe", "node tools/health-probe.ts");
    private static final Pattern VITEST_SETTING = Pattern.compile(
            "\\b(?:include|exclude|passWithNoTests|testNamePattern|dir|root|shard|retry)['\"]?\\s*:\\s*(?:\\[[^\\]]*\\]|[^,}\\s]+)");
    private static final List<String> VITEST_SELECTION = List.of("include: ['tests/**/*.test.{ts,tsx}']",
            "exclude: ['tests/**/*.integration.test.ts']", "include: ['tests/**/*.integration.test.ts']");
    private static final String NPM_ASSERTION =
            "test \"$(npm --version)\" = \"$(node -p \"require('./package.json').packageManager.slice(4)\")\"";
    private static final Pattern EXPRESSION = Pattern.compile("\\$\\{\\{((?:(?!}}).)*)}}", Pattern.DOTALL);
    private static final String MIGRATION_OPTIONS =
            " --spring.main.web-application-type=none --spring.main.keep-alive=false";
    private static final List<String> MIGRATION_STARTS = List.of(
            "java -jar base/backend/target/medi-wish.jar" + MIGRATION_OPTIONS,
            "java -jar backend/target/medi-wish.jar" + MIGRATION_OPTIONS,
            "java -jar backend/target/medi-wish.jar" + MIGRATION_OPTIONS);
    /** The documented harness line (frontend/docs/tests/browser/testApi.ts.md) around its inner command list. */
    private static final String HARNESS_PREFIX = "node --input-type=module -e \"import { execSync } from 'node:child_process'; "
            + "const { default: startTestApi, apiUrl } = await import('./tests/browser/testApi.ts'); "
            + "const stop = await startTestApi(); try { execSync('";
    private static final String HARNESS_SUFFIX = "', { stdio: 'inherit', env: { ...process.env, MEDI_WISH_API_URL: apiUrl } }); "
            + "} finally { await stop(); }\"";
    private static final String HARNESS_LINE = HARNESS_PREFIX
            + "node tools/health-probe.ts --wait 90 && npm run test:integration -- --reporter=json "
            + "--outputFile=test-results/smoke.json && npm run probe" + HARNESS_SUFFIX;
    /** The skipped-test guard line of ci.yml; ci/Test-CiAcceptance.ps1 proves how it behaves. */
    private static final String SKIP_GUARD = "node -e \"const r = JSON.parse(require('node:fs').readFileSync('test-results/smoke.json', 'utf8')); "
            + "const skipped = r.testResults.flatMap(file => file.assertionResults.filter(test => ['skipped', 'pending', 'todo'].includes(test.status))"
            + ".map(() => file.name)); "
            + "if (!r.numTotalTests || skipped.length) { console.error('Integration tests skipped or missing: ' + [...new Set(skipped)].join(', ')); "
            + "process.exit(1); } console.log('No unexpected skipped integration tests.');\"";

    static List<String> violations(Rule rule, Inputs input) {
        var problems = new ArrayList<String>();
        var workflow = input.workflow();
        var jobs = map(workflow.get("jobs"));
        var steps = steps(input);
        switch (rule) {
            case TRIGGERS -> {
                // SnakeYAML's YAML 1.1 resolves an unquoted on key to Boolean.TRUE.
                var on = map(workflow.containsKey("on") ? workflow.get("on") : workflow.get(true));
                if (!on.keySet().equals(Set.of("pull_request", "push", "workflow_dispatch"))
                        || on.get("pull_request") != null || on.get("workflow_dispatch") != null
                        || !Map.of("branches", List.of("dev", "test", "main")).equals(on.get("push"))) problems.add("trigger");
            }
            case PERMISSIONS -> {
                if (!Map.of("contents", "read").equals(map(workflow.get("permissions")))) problems.add("permissions");
                for (var job : jobs.values()) {
                    if (map(job).containsKey("permissions")) problems.add("job permissions");
                }
            }
            case ACTION_PINS -> {
                for (var step : steps) {
                    if (step.containsKey("uses") && !text(step.get("uses")).matches(
                            "(?:\\./\\.github/actions/test-db/?|actions/(?:checkout|setup-java|setup-node|cache|upload-artifact|download-artifact)@[0-9a-f]{40})")) {
                        problems.add("action pin SHA");
                    }
                }
            }
            case RUNNERS -> {
                for (var job : jobs.values()) {
                    if (!"ubuntu-26.04".equals(map(job).get("runs-on"))) problems.add("runner ubuntu");
                }
            }
            case IMAGES -> {
                String first = null;
                for (var entry : jobs.entrySet()) {
                    var job = map(entry.getValue());
                    if (job.containsKey("container")) problems.add("job container");
                    var services = map(job.get("services"));
                    if (!"frontend".equals(entry.getKey()) && services.isEmpty()) problems.add("postgres image missing");
                    for (var service : services.values()) {
                        var image = text(map(service).get("image"));
                        if (!image.matches("postgres:18(?:\\.\\d+)*@sha256:[0-9a-f]{64}")) problems.add("postgres image digest");
                        if (first != null && !first.equals(image)) problems.add("postgres services differ");
                        first = image;
                    }
                }
                if (workflow.containsKey("env") && map(workflow.get("env")).containsKey("PG_IMAGE")
                        && !text(map(workflow.get("env")).get("PG_IMAGE")).equals(first)) problems.add("postgres image differs");
                var composed = map(map(input.compose().get("services")).get("postgres")).get("image");
                if (!text(composed).equals(first)) problems.add("compose postgres image differs");
            }
            case JOBS -> {
                var required = List.of("backend", "frontend", "api-smoke", "browser", "migration-upgrade");
                if (!jobs.keySet().containsAll(required)) problems.add("required jobs");
                if (!"github.event_name == 'pull_request'".equals(condition(map(jobs.get("migration-upgrade")).get("if")))) {
                    problems.add("migration condition");
                }
                // Waiting for a job that a push skips would skip this one too, and the run would stay green.
                for (String name : required) {
                    Object needs = map(jobs.get(name)).get("needs");
                    var expected = name.equals("api-smoke") || name.equals("browser") ? List.of("backend") : List.of();
                    if (!expected.equals(needs instanceof String job ? List.of(job) : list(needs))) problems.add(name + " job dependency");
                }
            }
            case COMMANDS -> commands(input, steps, problems);
            case PATHS -> {
                for (var step : steps) {
                    String uses = text(step.get("uses"));
                    var with = map(step.get("with"));
                    if (!uses.matches("actions/(?:cache|upload-artifact)@.*")) continue;
                    for (String path : text(with.get("path")).split("\\R")) {
                        path = path.trim();
                        boolean jar = uses.startsWith("actions/upload-artifact@") && "backend/target/medi-wish.jar".equals(path);
                        boolean reports = uses.startsWith("actions/upload-artifact@")
                                && path.matches("backend/target/(?:surefire-reports|failsafe-reports|\\*-reports)/?");
                        if (path.contains(".next") || path.contains(".env") || path.contains("node_modules")
                                || path.contains("test-results") || path.contains("playwright-report")
                                || path.matches("(?i).*(?:trace|\\.zip|\\.webm|\\.png|\\.sql|dump).*")
                                || path.matches("(?:[/~]|[A-Za-z]:|(?:.*/)?\\.\\.(?:/|$)).*") // leaves the checkout
                                || path.contains("target") && !jar && !reports) problems.add("cache/artifact target path");
                        if (uses.startsWith("actions/upload-artifact@") && !jar
                                && !text(step.get("if")).contains("failure()")) problems.add("artifact must be failure only");
                    }
                }
                for (var required : Map.of(
                        "backend", List.of("backend/target/surefire-reports/", "backend/target/failsafe-reports/"),
                        "browser", List.of("frontend/playwright-output*.log")).entrySet()) {
                    if (list(map(jobs.get(required.getKey())).get("steps")).stream().map(CiWorkflowPolicy::map)
                            .noneMatch(step -> text(step.get("uses")).startsWith("actions/upload-artifact@")
                                    && "failure()".equals(condition(step.get("if")))
                                    && text(map(step.get("with")).get("path")).lines().map(String::trim).toList()
                                            .containsAll(required.getValue()))) {
                        problems.add(required.getKey() + " failure upload missing");
                    }
                }
            }
            case RETENTION -> {
                for (var step : steps) {
                    if (!text(step.get("uses")).startsWith("actions/upload-artifact@")) continue;
                    var with = map(step.get("with"));
                    int days = number(with.get("retention-days"));
                    if (days < 1 || days > 7) problems.add("retention-days");
                    if ("backend/target/medi-wish.jar".equals(with.get("path"))
                            && (days != 1 || !"error".equals(with.get("if-no-files-found")))) problems.add("jar retention or missing artifact");
                }
            }
            case CHECKOUT -> {
                for (var step : steps) {
                    if (text(step.get("uses")).startsWith("actions/checkout@")
                            && !Boolean.FALSE.equals(map(step.get("with")).get("persist-credentials"))) problems.add("persist-credentials");
                }
            }
            case CREDENTIALS -> {
                credentials(workflow, problems);
                credentials(input.action(), problems);
            }
            case VERSIONS -> versions(input, steps, problems);
            case WRAPPER -> {
                var properties = new Properties();
                try { properties.load(new StringReader(input.wrapper())); }
                catch (java.io.IOException exception) { throw new IllegalArgumentException(exception); }
                if (!properties.getProperty("distributionSha256Sum", "").matches("[0-9a-f]{64}")) problems.add("wrapper SHA256 checksum");
            }
            case NODE -> {
                String node = text(map(workflow.get("env")).get("NODE_VERSION"));
                var docker = Pattern.compile("node:(\\d+\\.\\d+\\.\\d+)").matcher(input.docker());
                int found = 0;
                while (docker.find()) { found++; if (!node.equals(docker.group(1))) problems.add("node frontend.Dockerfile"); }
                if (!Pattern.compile("ADD --checksum=sha256:[0-9a-f]{64} " + Pattern.quote(npmTarball(input)) + " ")
                        .matcher(input.docker()).find()) problems.add("npm frontend.Dockerfile");
                var engines = Pattern.compile("^>=(\\d+\\.\\d+\\.\\d+)\\s+<(\\d+)$")
                        .matcher(text(map(input.packageJson().get("engines")).get("node")));
                if (found == 0 || !node.matches("26\\.\\d+\\.\\d+") || !engines.matches()
                        || compare(node, engines.group(1)) < 0 || Integer.parseInt(node.split("\\.")[0]) >= Integer.parseInt(engines.group(2))) {
                    problems.add("node engines version");
                }
            }
            case MASKING -> {
                for (var step : steps) {
                    String run = text(step.get("run"));
                    if (!Pattern.compile("openssl rand|/dev/urandom|randomBytes|uuidgen").matcher(run).find()) continue;
                    int mask = run.indexOf("::add-mask::");
                    if (mask < 0) { problems.add("secret mask missing"); continue; }
                    for (String sink : List.of("GITHUB_ENV", "GITHUB_OUTPUT", "psql")) {
                        if (run.contains(sink) && run.indexOf(sink) < mask) problems.add("mask before use");
                    }
                    var exports = Pattern.compile("echo\\s+\\\"?([A-Z_]*(?:PASSWORD|SECRET|KEY)[A-Z_]*)=\\$\\{?(\\w+)").matcher(run);
                    while (exports.find()) {
                        String variable = Pattern.quote(exports.group(2));
                        var valueMask = Pattern.compile("::add-mask::\\$(?:\\{" + variable + "}|" + variable + "\\b)").matcher(run);
                        if (!valueMask.find()) { problems.add("export secret mask"); continue; }
                        var uses = Pattern.compile("\\$(?:\\{" + variable + "}|" + variable + "\\b)").matcher(run);
                        while (uses.find()) {
                            if (uses.start() < valueMask.start()) { problems.add("mask before secret use"); break; }
                        }
                    }
                }
            }
            case TIMEOUTS -> {
                for (var job : jobs.values()) {
                    int timeout = number(map(job).get("timeout-minutes"));
                    if (timeout < 1 || timeout > TIMEOUT_CAP_MINUTES) problems.add("timeout-minutes");
                }
            }
            case SECRET_REFERENCES -> {
                secretReferences(workflow, problems);
                secretReferences(input.action(), problems);
            }
            case EVENT_INJECTION -> {
                for (var step : steps) {
                    if (text(step.get("run")).contains("${{")) problems.add("expression in a run script");
                }
            }
            case LOCAL_HOSTS -> {
                localHosts(workflow, problems);
                localHosts(input.action(), problems);
            }
            case DATABASE_PORT -> databasePort(input, problems);
            case TEST_DB_ACTION -> testDbAction(input, problems);
            case MIGRATION_START -> migrationStart(input, problems);
            case API_SMOKE -> apiSmoke(input, problems);
            case BROWSER_COMMAND -> browserCommand(input, problems);
            case CONDITIONS -> conditions(input, problems);
            case RELEASE -> release(input, problems);
            case HOSTED -> hosted(input, problems);
        }
        return problems;
    }

    /** The manual release workflow: nothing is pushed unless CI passed for the commit and the images were proven. */
    private static void release(Inputs input, List<String> problems) {
        var workflow = input.release();
        var asWorkflow = new Inputs(workflow, Map.of(), input.pom(), input.wrapper(), input.docker(),
                input.packageJson(), input.browserConfig(), input.vitestConfig(), input.compatibilityTests(),
                input.backendDocker(), input.compose(), workflow, input.hostedCompose(), input.caddyfile(),
                input.hostedEnv(), input.hostedScript());
        for (var rule : RELEASE_SHARED_RULES) problems.addAll(violations(rule, asWorkflow));
        var on = map(workflow.containsKey("on") ? workflow.get("on") : workflow.get(true));
        if (!on.keySet().equals(Set.of("workflow_dispatch"))) problems.add("release trigger");
        if (!Map.of("contents", "read", "actions", "read", "packages", "write")
                .equals(map(workflow.get("permissions")))) problems.add("release permissions");
        var steps = steps(asWorkflow);
        var scopes = new ArrayList<Map<?, ?>>(steps);
        for (var job : map(workflow.get("jobs")).values()) {
            if (map(job).containsKey("permissions")) problems.add("job permissions");
            scopes.add(map(job));
        }
        for (var scope : scopes) {
            if (scope.containsKey("continue-on-error")) problems.add("continue-on-error");
            if (scope.containsKey("if") && !"failure()".equals(condition(scope.get("if")))) {
                problems.add("release step condition");
            }
        }
        int ciCheck = -1;
        int build = -1;
        int proof = -1;
        var pushes = new ArrayList<Integer>();
        for (int i = 0; i < steps.size(); i++) {
            String run = text(steps.get(i).get("run"));
            if (ciCheck < 0 && RELEASE_CI_CHECK.stream().allMatch(run::contains)) ciCheck = i;
            if (build < 0 && (run.contains("mvnw") || run.contains("docker build"))) build = i;
            if (proof < 0 && run.contains("hosted.sh deploy")) proof = i;
            if (run.contains("docker push")) {
                pushes.add(i);
                if (steps.get(i).containsKey("if")) problems.add("release step condition");
            }
            if (run.matches("(?s).*:latest\\b.*")
                    || run.lines().anyMatch(line -> line.contains("docker push") && !line.contains(":$GITHUB_SHA"))) {
                problems.add("image tag is not the commit SHA");
            }
        }
        if (ciCheck < 0 || ciCheck >= build) problems.add("CI check before the first build");
        if (pushes.size() != 1) problems.add("one push step");
        if (proof < 0 || !pushes.isEmpty() && pushes.getFirst() <= proof) problems.add("push before the proof");
    }

    /** The hosted stack: pinned images, one public service, memory limits, no secret and a quiet script. */
    private static void hosted(Inputs input, List<String> problems) {
        String database = text(map(input.workflow().get("env")).get("PG_IMAGE"));
        for (var entry : map(input.hostedCompose().get("services")).entrySet()) {
            var service = map(entry.getValue());
            String name = text(entry.getKey());
            String image = text(service.get("image"));
            if (image.startsWith(OWN_IMAGES)) {
                if (!image.endsWith(":${MEDI_WISH_SHA:?}")) problems.add("hosted image tag");
            } else if (!image.matches("[^@]+@sha256:[0-9a-f]{64}")) {
                problems.add("hosted image digest");
            }
            if (name.equals("postgres") && !image.equals(database)) problems.add("hosted postgres image differs");
            var ports = list(service.get("ports")).stream().map(Object::toString).toList();
            boolean allowed = switch (name) {
                case "caddy" -> ports.equals(CADDY_PORTS);
                case "backend" -> ports.stream().allMatch(port -> port.startsWith("127.0.0.1:"));
                default -> ports.isEmpty();
            };
            if (!allowed || service.containsKey("network_mode")) problems.add("hosted published ports");
            if (!service.containsKey("mem_limit")) problems.add("hosted memory limit");
        }
        credentials(withoutRequiredMarks(input.hostedCompose()), problems);
        walkStrings(input.hostedCompose(), value -> {
            if (value.contains(":-") && !CADDY_PORTS.contains(value)) problems.add("hosted default value");
        });

        var required = new HashSet<String>();
        walkStrings(input.hostedCompose(), value -> REQUIRED_IN_COMPOSE.matcher(value).results()
                .forEach(match -> required.add(match.group(1))));
        REQUIRED_IN_CADDYFILE.matcher(input.caddyfile()).results().forEach(match -> required.add(match.group(1)));
        required.removeAll(SCRIPT_SET_NAMES);
        var settings = input.hostedEnv().lines().filter(line -> !line.isBlank() && !line.startsWith("#")).toList();
        if (!settings.stream().map(line -> line.split("=", 2)[0]).collect(Collectors.toSet()).equals(required)) {
            problems.add("hosted.env.example names differ from the required ones");
        }
        if (!settings.stream().allMatch(line -> line.endsWith("="))) problems.add("hosted.env.example holds a value");

        var script = input.hostedScript();
        if (script.lines().noneMatch("set -Eeuo pipefail"::equals)) problems.add("hosted.sh strict mode");
        for (String forbidden : List.of("set -x", "curl", "NODE_TLS_REJECT_UNAUTHORIZED")) {
            if (script.contains(forbidden)) problems.add("hosted.sh uses " + forbidden);
        }
    }

    /** {@code ${NAME:?}} read as {@code $NAME}, so the credential scan does not take {@code ?} for a password. */
    private static Object withoutRequiredMarks(Object value) {
        if (value instanceof String text) return REQUIRED_IN_COMPOSE.matcher(text).replaceAll("\\$$1");
        if (value instanceof Map<?, ?> map) {
            var copy = new LinkedHashMap<Object, Object>();
            map.forEach((key, entry) -> copy.put(key, withoutRequiredMarks(entry)));
            return copy;
        }
        if (value instanceof List<?> list) return list.stream().map(CiWorkflowPolicy::withoutRequiredMarks).toList();
        return value;
    }

    /** Failures cannot be ignored, and no command, script, env key or selection setting can quietly run less. */
    private static void commands(Inputs input, List<Map<?, ?>> steps, List<String> problems) {
        var jobs = map(input.workflow().get("jobs"));
        envAllowList("workflow", input.workflow(), WORKFLOW_ENV_ALLOW_LIST, problems);
        for (var job : jobs.entrySet()) {
            if (map(job.getValue()).containsKey("continue-on-error")) problems.add("continue-on-error");
            envAllowList(text(job.getKey()), map(job.getValue()), JOB_ENV_ALLOW_LIST, problems);
        }
        for (var expected : BUILD_STEPS.entrySet()) {
            var built = new ArrayList<String>();
            for (Object value : list(map(jobs.get(expected.getKey())).get("steps"))) {
                var step = map(value);
                String run = text(step.get("run")).trim();
                if (run.contains("mvnw") || run.equals("npm run verify")) built.add(text(step.get("working-directory")) + "$ " + run);
                String path = text(map(step.get("with")).get("path")).trim();
                if (text(step.get("uses")).startsWith("actions/upload-artifact@") && path.equals("backend/target/medi-wish.jar")) {
                    built.add("upload " + path);
                }
            }
            if (!built.equals(expected.getValue())) problems.add(expected.getKey() + " build steps differ from the documented ones");
        }
        for (String test : COMPATIBILITY_TESTS) {
            String name = test.substring(test.lastIndexOf('/') + 1, test.lastIndexOf('.'));
            String source = input.compatibilityTests().getOrDefault(test, "");
            if (!Pattern.compile("(?m)^(?:public )?class " + name + "\\b").matcher(source).find()) {
                problems.add("compatibility test class missing: " + test);
            }
        }
        for (var script : SCRIPTS.entrySet()) {
            if (!script.getValue().equals(map(input.packageJson().get("scripts")).get(script.getKey()))) {
                problems.add("package.json " + script.getKey() + " script");
            }
        }
        if (!VITEST_SELECTION.equals(VITEST_SETTING.matcher(input.vitestConfig()).results().map(MatchResult::group).toList())) {
            problems.add("vitest config selects or retries tests");
        }
        for (var step : steps) {
            String run = text(step.get("run"));
            if (run.matches("(?s).*mvnw[^\\n]*\\s(?:-o|--offline)(?:\\s|$).*")) problems.add("offline Maven");
            if (Pattern.compile("\\bnpm\\s+(?:install|i)(?:\\s|$)").matcher(run).find()) problems.add("npm install; use npm ci");
            if (step.containsKey("continue-on-error")) problems.add("continue-on-error");
            envAllowList("step", step, STEP_ENV_ALLOW_LIST, problems);
            if (run.contains("||") && !run.trim().equals(SKIP_GUARD)) problems.add("ignored failure ||");
            if (step.containsKey("shell") && !"bash".equals(step.get("shell"))) problems.add("custom step shell");
            if (run.contains("GITHUB_ENV")) {
                var unlisted = Pattern.compile("\\becho\\s+[\"']?([A-Za-z_]\\w*)=").matcher(run).results()
                        .map(match -> match.group(1)).filter(name -> !name.matches(GITHUB_ENV_ALLOW_LIST)).toList();
                if (!unlisted.isEmpty()) problems.add("unlisted name written to GITHUB_ENV: " + unlisted);
            }
            if (run.contains("tee ") && !"bash".equals(step.get("shell")) && !run.contains("pipefail")) {
                problems.add("ignored failure pipefail");
            }
        }
    }

    private static void envAllowList(String owner, Map<?, ?> scope, Set<String> allowed, List<String> problems) {
        var extra = map(scope.get("env")).keySet().stream().filter(key -> !allowed.contains(key)).toList();
        if (!extra.isEmpty()) problems.add(owner + " env outside allow-list: " + extra);
    }

    /** Exact versions everywhere, the npm assertion, and the pom parts the integration and compatibility runs need. */
    private static void versions(Inputs input, List<Map<?, ?>> steps, List<String> problems) {
        checkPom(input.pom(), problems);
        for (String kind : List.of("dependencies", "devDependencies")) {
            for (Object version : map(input.packageJson().get(kind)).values()) {
                if (!text(version).matches("\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?")) problems.add("package.json dependency range");
            }
        }
        String java = text(map(input.workflow().get("env")).get("JAVA_VERSION"));
        if (!java.matches("25\\.\\d+\\.\\d+(?:\\.\\d+)?(?:\\+\\d+(?:\\.\\d+)?(?:\\.[A-Z]+)?)?")) {
            problems.add("JAVA_VERSION is not an exact Java 25 release");
        }
        // The image tag writes the build number after an underscore and has no ".0.LTS".
        if (!Pattern.compile("(?m)^FROM eclipse-temurin:" + Pattern.quote(java.replaceFirst("\\.0\\.LTS$", "").replace('+', '_')) + "-jre@sha256:[0-9a-f]{64}$")
                .matcher(input.backendDocker()).find()) problems.add("java backend.Dockerfile");
        for (var step : steps) {
            String uses = text(step.get("uses"));
            var with = map(step.get("with"));
            if (uses.startsWith("actions/setup-java@") && (!"${{ env.JAVA_VERSION }}".equals(with.get("java-version"))
                    || !"temurin".equals(with.get("distribution")))) problems.add("setup-java does not use JAVA_VERSION and temurin");
            if (uses.startsWith("actions/setup-node@") && !"${{ env.NODE_VERSION }}".equals(with.get("node-version"))) {
                problems.add("setup-node does not use NODE_VERSION");
            }
            String run = text(step.get("run"));
            if (run.contains("postgresql-client-18=") || run.contains("libpq5=") || run.contains("apt-archive.postgresql.org")) {
                problems.add("PostgreSQL client is pinned to a build or uses the PGDG archive");
            }
        }
        for (var job : map(input.workflow().get("jobs")).entrySet()) {
            var jobSteps = list(map(job.getValue()).get("steps")).stream().map(CiWorkflowPolicy::map).toList();
            if (jobSteps.stream().noneMatch(step -> text(step.get("uses")).startsWith("actions/setup-node@"))) continue;
            var lines = jobSteps.stream().flatMap(step -> Arrays.stream(text(step.get("run")).split("\\R")))
                    .map(String::trim).toList();
            if (!lines.contains(NPM_ASSERTION)) problems.add(job.getKey() + " does not assert the npm version");
            if (lines.stream().noneMatch(line -> line.contains(" " + npmTarball(input)))
                    || lines.stream().noneMatch(line -> line.matches("echo \"[0-9a-f]{128} .*\\| sha512sum -c -"))) {
                problems.add(job.getKey() + " does not install the pinned npm");
            }
        }
    }

    /** The registry tarball of the npm that packageManager names; the Node runner and image bundle an older one. */
    private static String npmTarball(Inputs input) {
        return "https://registry.npmjs.org/npm/-/npm-"
                + text(input.packageJson().get("packageManager")).replaceFirst("^npm@", "") + ".tgz";
    }

    /** Every service maps the cluster port, test-db and the job variables use it, and no other port appears. */
    private static void databasePort(Inputs input, List<String> problems) {
        for (var job : map(input.workflow().get("jobs")).values()) {
            for (var service : map(map(job).get("services")).values()) {
                if (!List.of(TEST_DB_PORT + ":5432").equals(list(map(service).get("ports")).stream().map(Object::toString).toList())) {
                    problems.add("service port mapping");
                }
            }
            var port = map(map(job).get("env")).get("TEST_DB_PORT");
            if (port != null && !TEST_DB_PORT.equals(text(port))) problems.add("TEST_DB_PORT");
        }
        var commands = new StringBuilder();
        for (Object step : list(map(input.action().get("runs")).get("steps"))) commands.append(text(map(step).get("run"))).append('\n');
        for (String required : List.of("-p " + TEST_DB_PORT, "TEST_DB_PORT=" + TEST_DB_PORT, "DB_PORT=" + TEST_DB_PORT)) {
            if (!commands.toString().contains(required)) problems.add("test-db port " + required);
        }
        if (Pattern.compile("(?<!\\d)5432(?!\\d)").matcher(commands).find()) problems.add("test-db default port 5432");
    }

    /** test-db installs pg_trgm for every job and creates a role only when the job does not bring its own. */
    private static void testDbAction(Inputs input, List<String> problems) {
        var ownRole = map(map(input.action().get("inputs")).get("own-role"));
        if (!"true".equals(text(ownRole.get("default")))) problems.add("own-role default");
        boolean trigram = false;
        for (Object value : list(map(input.action().get("runs")).get("steps"))) {
            var step = map(value);
            String run = text(step.get("run"));
            if (run.contains("CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public") && run.contains("-U postgres")
                    && !step.containsKey("if")) trigram = true;
            if ((run.contains("CREATE ROLE") || run.contains("GITHUB_ENV"))
                    && !"inputs.own-role == 'true'".equals(condition(step.get("if")))) problems.add("own-role step condition");
            if (text(step.get("env")).contains("inputs.")) problems.add("input in step env");
        }
        if (!trigram) problems.add("pg_trgm");
        var jobs = map(input.workflow().get("jobs"));
        for (String name : List.of("backend", "api-smoke", "browser", "migration-upgrade")) {
            var uses = list(map(jobs.get(name)).get("steps")).stream().map(CiWorkflowPolicy::map)
                    .filter(step -> text(step.get("uses")).startsWith("./.github/actions/test-db")).toList();
            if (uses.size() != 1) { problems.add("test-db in " + name); continue; }
            boolean harnessOwnsRole = List.of("api-smoke", "browser").contains(name);
            if (harnessOwnsRole != "false".equals(text(map(uses.get(0).get("with")).get("own-role")))) problems.add("own-role in " + name);
        }
    }

    /**
     * The one migration start set: DB_* from test-db, APP_ENVIRONMENT=testing and a generated JWT secret, non-web. The three
     * starts are whole lines in step order: the PR base jar, then the candidate jar twice, after the base worktree and both
     * builds exist.
     */
    private static void migrationStart(Inputs input, List<String> problems) {
        var job = map(map(input.workflow().get("jobs")).get("migration-upgrade"));
        if (!"testing".equals(text(map(job.get("env")).get("APP_ENVIRONMENT")))) problems.add("migration APP_ENVIRONMENT");
        if (!"${{ github.event.pull_request.base.sha }}".equals(text(map(job.get("env")).get("BASE_SHA")))) problems.add("migration BASE_SHA");
        boolean key = false;
        int worktree = -1;
        int basePackage = -1;
        int candidatePackage = -1;
        var starts = new ArrayList<String>();
        var startSteps = new ArrayList<Integer>();
        var steps = list(job.get("steps"));
        for (int i = 0; i < steps.size(); i++) {
            var step = map(steps.get(i));
            String run = text(step.get("run")).trim();
            if (run.contains("openssl rand -base64 32") && run.contains("APP_AUTH_JWT_SECRET=")) key = true;
            if (run.contains("git worktree add --detach base \"$BASE_SHA\"") && worktree < 0) worktree = i;
            if (run.contains("mvnw") && run.contains("-DskipTests package")) {
                if ("base/backend".equals(step.get("working-directory")) && basePackage < 0) basePackage = i;
                if ("backend".equals(step.get("working-directory")) && candidatePackage < 0) candidatePackage = i;
            }
            if (run.contains("java -jar")) { starts.add(run); startSteps.add(i); }
        }
        if (!key) problems.add("migration JWT secret");
        if (!starts.equals(MIGRATION_STARTS)) {
            problems.add("migration starts are not the documented base, candidate, candidate lines");
            return;
        }
        if (!(worktree >= 0 && worktree < basePackage && basePackage < startSteps.get(0))) problems.add("migration base worktree and package before the first start");
        if (!(candidatePackage >= 0 && candidatePackage < startSteps.get(1))) problems.add("migration candidate package before the upgrade start");
    }

    /** api-smoke runs only the documented test-API harness line, then fails on any unexpected skipped test. */
    private static void apiSmoke(Inputs input, List<String> problems) {
        var job = map(map(input.workflow().get("jobs")).get("api-smoke"));
        int harness = -1;
        int guard = -1;
        var steps = list(job.get("steps"));
        for (int i = 0; i < steps.size(); i++) {
            var step = map(steps.get(i));
            String run = text(step.get("run")).trim();
            if (text(step.get("uses")).startsWith("actions/upload-artifact@")) problems.add("api-smoke uploads a log");
            if (run.startsWith(HARNESS_PREFIX)) {
                harness = i;
                if (!run.equals(HARNESS_LINE) || step.containsKey("env")) problems.add("harness line differs from the documented command");
            } else if (run.equals(SKIP_GUARD)) {
                guard = i;
            }
        }
        if (harness < 0) problems.add("api-smoke without the test API harness");
        if (guard < 0 || guard < harness) problems.add("api-smoke skip guard differs or is missing after the harness");
    }

    /** browser runs the private-output wrapper twice, never Playwright directly, with every spec selected and nothing recorded. */
    private static void browserCommand(Inputs input, List<String> problems) {
        var job = map(map(input.workflow().get("jobs")).get("browser"));
        boolean plain = false;
        boolean sweep = false;
        for (Object value : list(job.get("steps"))) {
            var step = map(value);
            String run = text(step.get("run")).trim();
            if (Pattern.compile("\\bplaywright\\s+test\\b").matcher(run).find() || run.contains("test:browser")) {
                problems.add("browser runs Playwright directly");
            }
            if (run.contains("browser-test.ts")) {
                var env = map(step.get("env"));
                if (!run.equals("node tools/browser-test.ts") || !"frontend".equals(step.get("working-directory"))) {
                    problems.add("browser command differs from node tools/browser-test.ts");
                } else if (env.isEmpty() && !plain) plain = true;
                else if (Map.of("MEDI_WISH_TEST_CLOSURE_SWEEP", "PT1S").equals(env) && !sweep) sweep = true;
                else problems.add("browser run env");
            }
        }
        if (!plain || !sweep) problems.add("browser default and sweep runs");
        browserConfig(input.browserConfig(), problems);
    }

    /** Every value of each pinned key is compared, so a second per-project setting cannot slip in. */
    private static void browserConfig(String config, List<String> problems) {
        for (var expected : Map.of(
                "trace", List.of("'off'"), "video", List.of("'off'"), "screenshot", List.of("'off'"),
                "forbidOnly", List.of("true"), "channel", List.of("'chrome'", "'msedge'"), "retries", List.<String>of(),
                "testDir", List.of("'./tests/browser'")).entrySet()) {
            var values = Pattern.compile("\\b" + expected.getKey() + "['\"]?\\s*:\\s*([^,}\\s]+)").matcher(config)
                    .results().map(match -> match.group(1)).toList();
            if (!values.equals(expected.getValue())) problems.add("browser config " + expected.getKey());
        }
        // Remove the two allowed selections (the closure sweep, and Edge without the Chrome-only tests); no other may remain.
        var rest = config.replace("process.env[closureSweepVariable] ? { grep: /@t47-sweep/ } : {}", "")
                .replaceFirst("(name:\\s*'msedge',(?:\\s|//[^\\n]*)*(?:use:\\s*\\{[^{}]*\\},(?:\\s|//[^\\n]*)*)?)"
                        + "grepInvert:\\s*/@chrome-only/", "$1");
        if (Pattern.compile("\\b(?:grep|grepInvert|testMatch|testIgnore|shard)['\"]?\\s*:").matcher(rest).find()) {
            problems.add("browser config selects tests");
        }
    }

    /** Only the conditions the documented jobs rely on may skip a job or step; any other `if` could disable a check. */
    private static void conditions(Inputs input, List<String> problems) {
        for (var entry : map(input.workflow().get("jobs")).entrySet()) {
            var job = map(entry.getValue());
            if (job.containsKey("if") && !("migration-upgrade".equals(entry.getKey())
                    && "github.event_name == 'pull_request'".equals(condition(job.get("if"))))) problems.add("job condition");
            for (Object value : list(job.get("steps"))) {
                var step = map(value);
                if (!step.containsKey("if")) continue;
                String run = text(step.get("run"));
                boolean failureUpload = "failure()".equals(condition(step.get("if")))
                        && text(step.get("uses")).startsWith("actions/upload-artifact@");
                boolean diagnosticsCopy = "always()".equals(condition(step.get("if"))) && run.contains("playwright-output-default.log");
                if (!failureUpload && !diagnosticsCopy) problems.add("step condition");
            }
        }
        for (Object value : list(map(input.action().get("runs")).get("steps"))) {
            var step = map(value);
            if (step.containsKey("if") && !("inputs.own-role == 'true'".equals(condition(step.get("if")))
                    && text(step.get("run")).contains("CREATE ROLE"))) problems.add("action step condition");
        }
    }

    /** A condition without its optional expression delimiters. */
    private static String condition(Object value) {
        String text = text(value).trim();
        return text.startsWith("${{") && text.endsWith("}}") ? text.substring(3, text.length() - 2).trim() : text;
    }

    private static void checkPom(String pom, List<String> problems) {
        try {
            var factory = DocumentBuilderFactory.newInstance();
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            var doc = factory.newDocumentBuilder().parse(new InputSource(new StringReader(pom)));
            var properties = new HashMap<String, String>();
            var groups = doc.getElementsByTagName("properties");
            for (int i = 0; i < groups.getLength(); i++) {
                var children = groups.item(i).getChildNodes();
                for (int j = 0; j < children.getLength(); j++) properties.put(children.item(j).getNodeName(), children.item(j).getTextContent().trim());
            }
            var versions = doc.getElementsByTagName("version");
            for (int i = 0; i < versions.getLength(); i++) {
                var element = versions.item(i);
                if ("project".equals(element.getParentNode().getNodeName())) continue;
                String value = element.getTextContent().trim();
                if (value.startsWith("${") && value.endsWith("}")) value = properties.getOrDefault(value.substring(2, value.length()-1), value);
                if (value.matches("LATEST|RELEASE|.*SNAPSHOT.*|.*[\\[(].*")) problems.add("pom dependency version range or SNAPSHOT");
            }
            // Full paths: a plugin or profile that is commented out or moved does not count.
            var xpath = XPathFactory.newInstance().newXPath();
            for (var required : Map.of(
                    "failsafe plugin", "/project/build/plugins/plugin[artifactId='maven-failsafe-plugin']",
                    "compatibility libraries", "/project/profiles/profile[id='compatibility']/dependencies"
                            + "[dependency/artifactId='jobrunr-spring-boot-4-starter'"
                            + " and dependency/artifactId='springdoc-openapi-starter-webmvc-api']").entrySet()) {
                if (!(Boolean) xpath.evaluate(required.getValue(), doc, XPathConstants.BOOLEAN)) {
                    problems.add("pom lacks the " + required.getKey());
                }
            }
        } catch (Exception exception) { throw new IllegalArgumentException("Invalid pom.xml", exception); }
    }

    private static void credentials(Object object, List<String> problems) {
        if (object instanceof Map<?, ?> map) {
            for (var entry : map.entrySet()) {
                String key = text(entry.getKey());
                Object value = entry.getValue();
                if (key.matches("(?i).*(?:password|passwd|secret).*")
                        && !(value instanceof Map) && !(value instanceof List)
                        && !text(value).equals("ci-local-only") && !text(value).startsWith("$")) problems.add("literal password credential");
                credentials(value, problems);
            }
        } else if (object instanceof List<?> list) { for (Object item : list) credentials(item, problems); }
        else if (object instanceof String text) {
            var values = Pattern.compile("(?im)\\b[\\w-]*(?:password|passwd|secret)[\\w-]*\\s*[:=]\\s*['\\\"]?([^'\\\"\\s#,}\\]]*)").matcher(text);
            while (values.find()) {
                String value = values.group(1);
                if (!value.isEmpty() && !value.equals("ci-local-only") && !value.startsWith("$")) problems.add("literal password secret");
            }
        }
    }

    /** Any expression naming the secrets context, however it is wrapped. */
    private static void secretReferences(Object value, List<String> problems) {
        walkStrings(value, text -> {
            var expressions = EXPRESSION.matcher(text);
            while (expressions.find()) {
                if (Pattern.compile("(?i)\\bsecrets\\b").matcher(expressions.group(1)).find()) problems.add("secret reference");
            }
        });
    }

    private static void localHosts(Object object, List<String> problems) {
        if (object instanceof Map<?, ?> map) {
            for (var entry : map.entrySet()) {
                if (List.of("DB_HOST", "TEST_DB_HOST", "PGHOST").contains(entry.getKey())
                        && !List.of("127.0.0.1", "localhost").contains(text(entry.getValue()))) problems.add("non-local database host");
                localHosts(entry.getValue(), problems);
            }
        } else if (object instanceof List<?> list) { for (Object item : list) localHosts(item, problems); }
        else if (object instanceof String text) {
            var hosts = Pattern.compile("\\b(?:TEST_DB_HOST|DB_HOST|PGHOST)\\s*[:=]\\s*['\\\"]?([^'\\\"\\s#,}\\]]+)").matcher(text);
            while (hosts.find()) if (!List.of("127.0.0.1", "localhost").contains(hosts.group(1))) problems.add("non-local database host");
            var psql = Pattern.compile("\\bpsql\\b[^\\n]*\\s-h\\s+(\\S+)").matcher(text);
            while (psql.find()) if (!List.of("127.0.0.1", "localhost").contains(psql.group(1)) && !psql.group(1).startsWith("$")) problems.add("non-local psql host");
        }
    }

    private static List<Map<?, ?>> steps(Inputs input) {
        var result = new ArrayList<Map<?, ?>>();
        for (var job : map(input.workflow().get("jobs")).values()) {
            for (Object value : list(map(job).get("steps"))) {
                var step = new LinkedHashMap<Object, Object>(map(value));
                if (!step.containsKey("shell")) {
                    Object shell = map(map(map(job).get("defaults")).get("run")).get("shell");
                    if (shell == null) shell = map(map(input.workflow().get("defaults")).get("run")).get("shell");
                    if (shell != null) step.put("shell", shell);
                }
                result.add(step);
            }
        }
        for (Object step : list(map(input.action().get("runs")).get("steps"))) result.add(map(step));
        return result;
    }
    /** Visits every string key and value, so a variable name is inspected as well as its content. */
    private static void walkStrings(Object value, Consumer<String> consumer) {
        if (value instanceof String text) consumer.accept(text);
        else if (value instanceof Map<?, ?> map) for (var entry : map.entrySet()) { walkStrings(entry.getKey(), consumer); walkStrings(entry.getValue(), consumer); }
        else if (value instanceof List<?> list) for (Object item : list) walkStrings(item, consumer);
    }
    private static int compare(String left, String right) {
        String[] a = left.split("\\."), b = right.split("\\.");
        for (int i = 0; i < 3; i++) {
            int difference = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (difference != 0) return difference;
        }
        return 0;
    }
    private static Map<?, ?> map(Object value) { return value instanceof Map<?, ?> map ? map : Map.of(); }
    private static List<?> list(Object value) { return value instanceof List<?> list ? list : List.of(); }
    private static String text(Object value) { return value == null ? "" : value.toString(); }
    private static int number(Object value) { return value instanceof Number number ? number.intValue() : -1; }
}
