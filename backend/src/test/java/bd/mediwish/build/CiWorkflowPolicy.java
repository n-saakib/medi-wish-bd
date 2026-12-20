package bd.mediwish.build;

import java.io.StringReader;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.regex.Pattern;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.xml.sax.InputSource;

/** Test-only policy over parsed CI inputs; never executes workflow commands. */
final class CiWorkflowPolicy {
    enum Rule {
        TRIGGERS, PERMISSIONS, ACTION_PINS, RUNNERS, IMAGES, JOBS, COMMANDS, PATHS,
        RETENTION, CHECKOUT, CREDENTIALS, VERSIONS, WRAPPER, NODE, MASKING,
        TIMEOUTS, SECRET_REFERENCES, EVENT_INJECTION, LOCAL_HOSTS,
        DATABASE_PORT, TEST_DB_ACTION, MIGRATION_START, API_SMOKE, BROWSER_COMMAND, CONDITIONS
    }
    /** GitHub's per-job ceiling; the accepted suites are too long for a tighter fixed cap. */
    static final int TIMEOUT_CAP_MINUTES = 360;
    /** The cluster port every database service, psql and TEST_DB_PORT uses (testApi.ts accepts only 55432 or 55433). */
    private static final String TEST_DB_PORT = "55432";
    /** The only step env key a workflow step may set: the browser closure-sweep opt-in. */
    private static final Set<String> STEP_ENV_ALLOW_LIST = Set.of("MEDI_WISH_TEST_CLOSURE_SWEEP");
    /** The documented harness line (frontend/docs/tests/browser/testApi.ts.md) around its inner command list. */
    static final String HARNESS_PREFIX = "node --input-type=module -e \"import { execSync } from 'node:child_process'; "
            + "const { default: startTestApi, apiUrl } = await import('./tests/browser/testApi.ts'); "
            + "const stop = await startTestApi(); try { execSync('";
    static final String HARNESS_SUFFIX = "', { stdio: 'inherit', env: { ...process.env, MEDI_WISH_API_URL: apiUrl } }); "
            + "} finally { await stop(); }\"";
    record Inputs(Map<?, ?> workflow, Map<?, ?> action, String pom, String wrapper, String docker, String engines) {}

    static List<String> violations(Rule rule, Inputs input) {
        var problems = new ArrayList<String>();
        var workflow = input.workflow();
        var jobs = map(workflow.get("jobs"));
        var steps = steps(input);
        switch (rule) {
            case TRIGGERS -> {
                // SnakeYAML's YAML 1.1 resolves an unquoted on key to Boolean.TRUE.
                var on = map(workflow.containsKey("on") ? workflow.get("on") : workflow.get(true));
                if (!on.keySet().containsAll(List.of("pull_request", "push", "workflow_dispatch"))
                        || on.containsKey("pull_request_target") || on.containsKey("workflow_run")
                        || !list(map(on.get("push")).get("branches")).containsAll(List.of("dev", "test", "main"))) {
                    problems.add("trigger");
                }
            }
            case PERMISSIONS -> {
                if (!Map.of("contents", "read").equals(map(workflow.get("permissions")))) problems.add("permissions");
                for (var job : jobs.values()) {
                    Object permissions = map(job).get("permissions");
                    if ("write-all".equals(permissions)
                            || map(permissions).values().stream().anyMatch("write"::equals)) problems.add("job permissions");
                }
            }
            case ACTION_PINS -> {
                for (var step : steps) {
                    if (step.containsKey("uses") && !text(step.get("uses")).matches(
                            "(?:\\./\\.github/actions/[a-z-]+/?|actions/(?:checkout|setup-java|setup-node|cache|upload-artifact|download-artifact)@[0-9a-f]{40})")) {
                        problems.add("action pin SHA");
                    }
                }
            }
            case RUNNERS -> {
                for (var job : jobs.values()) {
                    if (!"ubuntu-24.04".equals(map(job).get("runs-on"))) problems.add("runner ubuntu");
                }
            }
            case IMAGES -> {
                String first = null;
                for (var entry : jobs.entrySet()) {
                    var services = map(map(entry.getValue()).get("services"));
                    if (!"frontend".equals(entry.getKey()) && services.isEmpty()) problems.add("postgres image missing");
                    for (var service : services.values()) {
                        var image = text(map(service).get("image"));
                        if (!image.matches("postgres:18(?:\\.\\d+)*@sha256:[0-9a-f]{64}")
                                || first != null && !first.equals(image)) problems.add("postgres image digest");
                        first = image;
                    }
                }
                if (workflow.containsKey("env") && map(workflow.get("env")).containsKey("PG_IMAGE")
                        && !text(map(workflow.get("env")).get("PG_IMAGE")).equals(first)) problems.add("postgres image differs");
            }
            case JOBS -> {
                if (!jobs.keySet().containsAll(List.of("backend", "frontend", "api-smoke", "browser", "migration-upgrade"))) {
                    problems.add("required jobs");
                }
                if (!"github.event_name == 'pull_request'".equals(condition(map(jobs.get("migration-upgrade")).get("if")))) {
                    problems.add("migration condition");
                }
                for (String name : List.of("api-smoke", "browser")) {
                    Object needs = map(jobs.get(name)).get("needs");
                    if (!"backend".equals(needs) && !list(needs).contains("backend")) problems.add(name + " job dependency");
                }
            }
            case COMMANDS -> {
                for (var job : jobs.values()) {
                    if (Boolean.TRUE.equals(map(job).get("continue-on-error"))) problems.add("continue-on-error");
                }
                for (var step : steps) {
                    String run = text(step.get("run"));
                    if (run.matches("(?s).*mvnw[^\\n]*\\s(?:-o|--offline)(?:\\s|$).*")) problems.add("offline Maven");
                    if (Pattern.compile("\\bnpm\\s+(?:install|i)(?:\\s|$)").matcher(run).find()) problems.add("npm install; use npm ci");
                    if (Boolean.TRUE.equals(step.get("continue-on-error"))) problems.add("continue-on-error");
                    if (!STEP_ENV_ALLOW_LIST.containsAll(map(step.get("env")).keySet())) problems.add("step env outside allow-list");
                    if (run.contains("|| true")) problems.add("ignored failure || true");
                    if (run.contains("tee ") && !"bash".equals(step.get("shell")) && !run.contains("pipefail")) problems.add("ignored failure pipefail");
                }
            }
            case PATHS -> {
                for (var step : steps) {
                    String uses = text(step.get("uses"));
                    var with = map(step.get("with"));
                    if (uses.startsWith("actions/setup-node@") && with.containsKey("cache")
                            && !"frontend/package-lock.json".equals(with.get("cache-dependency-path"))) problems.add("cache dependency path");
                    if (!uses.matches("actions/(?:cache|upload-artifact)@.*")) continue;
                    for (String path : text(with.get("path")).split("\\R")) {
                        path = path.trim();
                        boolean jar = uses.startsWith("actions/upload-artifact@") && "backend/target/medi-wish.jar".equals(path);
                        boolean reports = uses.startsWith("actions/upload-artifact@")
                                && path.matches("backend/target/(?:surefire-reports|failsafe-reports|\\*-reports)/?");
                        if (path.contains(".next") || path.contains(".env") || path.contains("node_modules")
                                || path.contains("test-results") || path.contains("playwright-report")
                                || path.matches("(?i).*(?:trace|\\.zip|\\.webm|\\.png|\\.sql|dump).*")
                                || path.contains("target") && !jar && !reports) problems.add("cache/artifact target path");
                        if (uses.startsWith("actions/upload-artifact@") && !jar
                                && !text(step.get("if")).contains("failure()")) problems.add("artifact must be failure only");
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
            case CREDENTIALS -> credentials(workflow, problems);
            case VERSIONS -> {
                checkPom(input.pom(), problems);
                for (var step : steps) {
                    String run = text(step.get("run"));
                    if (run.contains("postgresql-client-18=")
                            && (!run.contains("https://apt-archive.postgresql.org/pub/repos/apt")
                            || !run.contains("noble-pgdg-archive"))) {
                        problems.add("exact PostgreSQL client versions require the historical PGDG archive");
                    }
                }
            }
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
                var engines = Pattern.compile("^>=(\\d+\\.\\d+\\.\\d+)\\s+<(\\d+)$").matcher(input.engines());
                if (found == 0 || !node.matches("24\\.\\d+\\.\\d+") || !engines.matches()
                        || compare(node, engines.group(1)) < 0 || Integer.parseInt(node.split("\\.")[0]) >= Integer.parseInt(engines.group(2))) {
                    problems.add("node engines version");
                }
            }
            case MASKING -> {
                for (var step : steps) {
                    String run = text(step.get("run"));
                    if (!run.contains("openssl rand")) continue;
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
            case SECRET_REFERENCES -> walkStrings(workflow, text -> {
                if (Pattern.compile("\\$\\{\\{\\s*secrets\\.").matcher(text).find()) problems.add("secret reference");
            });
            case EVENT_INJECTION -> {
                for (var step : steps) {
                    var expressions = Pattern.compile("\\$\\{\\{([^}]+)}}").matcher(text(step.get("run")));
                    while (expressions.find()) {
                        String expression = expressions.group(1).trim();
                        if ((expression.contains("github.event.") || expression.contains("github.head_ref"))
                                && !"github.event.pull_request.base.sha".equals(expression)) problems.add("event injection github.event");
                    }
                }
            }
            case LOCAL_HOSTS -> localHosts(workflow, problems);
            case DATABASE_PORT -> databasePort(input, problems);
            case TEST_DB_ACTION -> testDbAction(input, problems);
            case MIGRATION_START -> migrationStart(input, problems);
            case API_SMOKE -> apiSmoke(input, problems);
            case BROWSER_COMMAND -> browserCommand(input, problems);
            case CONDITIONS -> conditions(input, problems);
        }
        if (rule == Rule.CREDENTIALS) credentials(input.action(), problems);
        if (rule == Rule.SECRET_REFERENCES) walkStrings(input.action(), text -> {
            if (Pattern.compile("\\$\\{\\{\\s*secrets\\.").matcher(text).find()) problems.add("secret reference");
        });
        if (rule == Rule.LOCAL_HOSTS) localHosts(input.action(), problems);
        return problems;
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
     * starts run in step order: the PR base jar, then the candidate jar twice, after the base worktree and both builds exist.
     */
    private static void migrationStart(Inputs input, List<String> problems) {
        var job = map(map(input.workflow().get("jobs")).get("migration-upgrade"));
        if (!"testing".equals(text(map(job.get("env")).get("APP_ENVIRONMENT")))) problems.add("migration APP_ENVIRONMENT");
        if (!"${{ github.event.pull_request.base.sha }}".equals(text(map(job.get("env")).get("BASE_SHA")))) problems.add("migration BASE_SHA");
        walkStrings(input.workflow(), text -> { if (text.contains("MFA")) problems.add("removed MFA key"); });
        boolean key = false;
        int worktree = -1;
        int basePackage = -1;
        int candidatePackage = -1;
        var jars = new ArrayList<String>();
        var jarSteps = new ArrayList<Integer>();
        var steps = list(job.get("steps"));
        for (int i = 0; i < steps.size(); i++) {
            var step = map(steps.get(i));
            String run = text(step.get("run"));
            if (run.contains("openssl rand -base64 32") && run.contains("APP_AUTH_JWT_SECRET=")) key = true;
            if (run.contains("git worktree add --detach base \"$BASE_SHA\"") && worktree < 0) worktree = i;
            if (run.contains("mvnw") && run.contains("-DskipTests package")) {
                if ("base/backend".equals(step.get("working-directory")) && basePackage < 0) basePackage = i;
                if ("backend".equals(step.get("working-directory")) && candidatePackage < 0) candidatePackage = i;
            }
            var starts = Pattern.compile("java -jar (\\S+)").matcher(run);
            while (starts.find()) { jars.add(starts.group(1)); jarSteps.add(i); }
            if (!run.contains("java -jar")) continue;
            if (!run.contains("--spring.main.web-application-type=none") || !run.contains("--spring.main.keep-alive=false")) {
                problems.add("migration start is not migration-only");
            }
        }
        if (!key) problems.add("migration JWT secret");
        if (jars.size() != 3) { problems.add("migration starts"); return; }
        if (!"base/backend/target/medi-wish.jar".equals(jars.get(0))) problems.add("migration base jar is not the first start");
        if (!"backend/target/medi-wish.jar".equals(jars.get(1)) || !"backend/target/medi-wish.jar".equals(jars.get(2))) {
            problems.add("migration candidate jar is not the second and third start");
        }
        if (!(worktree >= 0 && worktree < basePackage && basePackage < jarSteps.get(0))) problems.add("migration base worktree and package before the first start");
        if (!(candidatePackage >= 0 && candidatePackage < jarSteps.get(1))) problems.add("migration candidate package before the upgrade start");
    }

    /** api-smoke runs only the documented test-API harness line, then fails on any unexpected skipped test. */
    private static void apiSmoke(Inputs input, List<String> problems) {
        var job = map(map(input.workflow().get("jobs")).get("api-smoke"));
        databaseEnvironment(job, problems);
        int harness = -1;
        int guard = -1;
        var steps = list(job.get("steps"));
        for (int i = 0; i < steps.size(); i++) {
            var step = map(steps.get(i));
            String run = text(step.get("run")).trim();
            if (run.contains("java -jar") || run.contains("openssl") || run.contains("APP_AUTH")) problems.add("api-smoke starts the jar itself");
            if (text(step.get("uses")).startsWith("actions/upload-artifact@")) problems.add("api-smoke uploads a log");
            if (run.startsWith(HARNESS_PREFIX)) {
                if (harness >= 0) problems.add("second harness line");
                harness = i;
                if (!run.endsWith(HARNESS_SUFFIX) || step.containsKey("env")) problems.add("harness line differs from the documented command");
                String inner = run.length() >= HARNESS_PREFIX.length() + HARNESS_SUFFIX.length()
                        ? run.substring(HARNESS_PREFIX.length(), run.length() - HARNESS_SUFFIX.length()) : "";
                for (String part : List.of("node tools/health-probe.ts --wait", "npm run test:integration", "--reporter=json",
                        "--outputFile=test-results/smoke.json", "npm run probe")) {
                    if (!inner.contains(part)) problems.add("harness command lacks " + part);
                }
            } else if (run.startsWith("node -e") && run.contains("test-results/smoke.json")) {
                guard = i;
                for (String part : List.of("skipped", "pending", "todo", "[.]demo[.]integration[.]test[.]ts", "numTotalTests")) {
                    if (!run.contains(part)) problems.add("skip guard lacks " + part);
                }
            }
        }
        if (harness < 0) problems.add("api-smoke without the test API harness");
        if (guard < 0 || guard < harness) problems.add("api-smoke skip guard after the harness");
    }

    /** browser runs the private-output wrapper twice, never Playwright directly, and keeps both diagnostics. */
    private static void browserCommand(Inputs input, List<String> problems) {
        var job = map(map(input.workflow().get("jobs")).get("browser"));
        databaseEnvironment(job, problems);
        int plain = -1;
        int copy = -1;
        int sweep = -1;
        boolean upload = false;
        var steps = list(job.get("steps"));
        for (int i = 0; i < steps.size(); i++) {
            var step = map(steps.get(i));
            String run = text(step.get("run")).trim();
            if (Pattern.compile("\\bplaywright\\s+test\\b").matcher(run).find() || run.contains("test:browser")) {
                problems.add("browser runs Playwright directly");
            }
            if (run.contains("browser-test.ts")) {
                var env = map(step.get("env"));
                if (!run.equals("node tools/browser-test.ts") || !"frontend".equals(step.get("working-directory"))) {
                    problems.add("browser command differs from node tools/browser-test.ts");
                } else if (env.isEmpty() && plain < 0) plain = i;
                else if (Map.of("MEDI_WISH_TEST_CLOSURE_SWEEP", "PT1S").equals(env) && sweep < 0) sweep = i;
                else problems.add("browser run env");
            }
            if (run.contains("playwright-output-default.log")) {
                copy = i;
                if (!"always()".equals(condition(step.get("if"))) || !run.contains("cp playwright-output.log playwright-output-default.log")) {
                    problems.add("default diagnostics copy");
                }
            }
            if (text(step.get("uses")).startsWith("actions/upload-artifact@")
                    && "frontend/playwright-output*.log".equals(map(step.get("with")).get("path"))
                    && text(step.get("if")).contains("failure()")) upload = true;
        }
        if (plain < 0 || sweep < 0) problems.add("browser default and sweep runs");
        if (!(plain < copy && copy < sweep)) problems.add("browser run order");
        if (!upload) problems.add("browser diagnostics upload");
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

    private static void databaseEnvironment(Map<?, ?> job, List<String> problems) {
        var env = map(job.get("env"));
        for (var expected : Map.of("TEST_DB_HOST", "127.0.0.1", "TEST_DB_PORT", TEST_DB_PORT, "TEST_DB_ADMIN", "postgres",
                "PGPASSWORD", "ci-local-only", "PSQL", "/usr/lib/postgresql/18/bin/psql").entrySet()) {
            if (!expected.getValue().equals(text(env.get(expected.getKey())))) problems.add("job env " + expected.getKey());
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
            var properties = new java.util.HashMap<String, String>();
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
                if (value.contains("SNAPSHOT") || List.of("LATEST", "RELEASE").contains(value)
                        || value.contains("[") || value.contains("(")) problems.add("pom dependency version range or SNAPSHOT");
            }
        } catch (Exception exception) { throw new IllegalArgumentException("Invalid pom.xml", exception); }
    }

    private static void credentials(Object object, List<String> problems) {
        if (object instanceof Map<?, ?> map) {
            for (var entry : map.entrySet()) {
                String key = text(entry.getKey());
                Object value = entry.getValue();
                if (key.matches("(?i).*(?:password|passwd|secret).*")
                        && (value == null || value instanceof String || value instanceof Number || value instanceof Boolean)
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
                var step = new java.util.LinkedHashMap<Object, Object>(map(value));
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
    private static void walkStrings(Object value, java.util.function.Consumer<String> consumer) {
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
