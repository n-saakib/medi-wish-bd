package bd.mediwish.build;

import java.io.StringReader;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.regex.Pattern;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.xml.sax.InputSource;

/** Test-only policy over parsed CI inputs; never executes workflow commands. */
final class CiWorkflowPolicy {
    enum Rule {
        TRIGGERS, PERMISSIONS, ACTION_PINS, RUNNERS, IMAGES, JOBS, COMMANDS, PATHS,
        RETENTION, CHECKOUT, CREDENTIALS, VERSIONS, WRAPPER, NODE, MASKING,
        TIMEOUTS, SECRET_REFERENCES, EVENT_INJECTION, LOCAL_HOSTS
    }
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
                String condition = text(map(jobs.get("migration-upgrade")).get("if")).trim();
                if (condition.startsWith("${{") && condition.endsWith("}}")) condition = condition.substring(3, condition.length() - 2).trim();
                if (!"github.event_name == 'pull_request'".equals(condition)) problems.add("migration condition");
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
                    if (timeout < 1 || timeout > 30) problems.add("timeout-minutes");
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
        }
        if (rule == Rule.CREDENTIALS) credentials(input.action(), problems);
        if (rule == Rule.SECRET_REFERENCES) walkStrings(input.action(), text -> {
            if (Pattern.compile("\\$\\{\\{\\s*secrets\\.").matcher(text).find()) problems.add("secret reference");
        });
        if (rule == Rule.LOCAL_HOSTS) localHosts(input.action(), problems);
        return problems;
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
    private static void walkStrings(Object value, java.util.function.Consumer<String> consumer) {
        if (value instanceof String text) consumer.accept(text);
        else if (value instanceof Map<?, ?> map) for (Object item : map.values()) walkStrings(item, consumer);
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
