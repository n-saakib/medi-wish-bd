package bd.mediwish.catalog;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Deque;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Ticket 27 controlled SSLCommerz session endpoint (E2E plan section 4): a JDK {@link HttpServer} on a random loopback
 * port whose executor gives every exchange its own virtual thread, so a {@code HOLD} never blocks later calls. It serves
 * {@code POST /gwprocess/v4/api.php} and {@code GET /gateway/<sessionkey>}. Each session call is recorded with its
 * decoded form (the store password only as {@code credentialMatches}) and answered by the next scripted {@link Step};
 * an empty script answers {@link #SESSION}. One instance per IT class; each test calls {@link #reset()} first. The real
 * production adapter is pointed at it through {@code app.payments.sslcommerz.base-url}; there is no fake in production.
 */
final class ControlledSslCommerz implements AutoCloseable {
    static final String SESSION_PATH = "/gwprocess/v4/api.php";
    static final String GATEWAY_PATH = "/gateway/";
    /** An origin never listed in {@code gateway-page-origins}; nothing ever fetches it. */
    static final String FOREIGN_ORIGIN = "http://foreign-gateway.mediwish.test";

    static final Step SESSION = new Step(Step.Kind.SESSION, null);
    static final Step FOREIGN_URL = new Step(Step.Kind.FOREIGN_URL, null);
    static final Step FAILED = new Step(Step.Kind.FAILED, null);
    /** {@code 200} with a body that is not JSON. */
    static final Step MALFORMED = new Step(Step.Kind.MALFORMED, null);
    /** {@code 200} JSON {@code SUCCESS} without a {@code GatewayPageURL}. */
    static final Step MALFORMED_NO_URL = new Step(Step.Kind.MALFORMED_NO_URL, null);
    static final Step ERROR_5XX = new Step(Step.Kind.ERROR_5XX, null);
    /** {@code 429} with an empty body (TESTING's rate limit). */
    static final Step ERROR_429 = new Step(Step.Kind.ERROR_429, null);
    /** {@code 400} with a JSON body whose status is neither {@code SUCCESS} nor {@code FAILED}. */
    static final Step ERROR_400_JSON = new Step(Step.Kind.ERROR_400_JSON, null);
    static final Step HOLD = new Step(Step.Kind.HOLD, null);
    static final Step RESET_AFTER_RECEIPT = new Step(Step.Kind.RESET_AFTER_RECEIPT, null);

    private static final SecureRandom RANDOM = new SecureRandom();

    /** One scripted answer; {@code callback} is set only for {@code RUN_AFTER_RECEIPT}. */
    record Step(Kind kind, Runnable callback) {
        enum Kind {
            SESSION, FOREIGN_URL, FAILED, MALFORMED, MALFORMED_NO_URL, ERROR_5XX, ERROR_429, ERROR_400_JSON, HOLD,
            RESET_AFTER_RECEIPT, RUN_AFTER_RECEIPT
        }
    }

    /** Records the call, runs {@code callback} (for example {@code proxy::disconnect}), then answers {@code SESSION}. */
    static Step runAfterReceipt(Runnable callback) { return new Step(Step.Kind.RUN_AFTER_RECEIPT, callback); }

    /**
     * One recorded session call: the decoded form without {@code store_passwd}, whether the store id and password
     * equal this stub's, and the session key handed out (null when the answer carried none).
     */
    record Call(Map<String, String> form, boolean credentialMatches, String sessionKey) {
        String field(String name) { return form.get(name); }
        String tranId() { return form.get("tran_id"); }
    }

    private final HttpServer server;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final Duration holdBound;
    private final String storeId = "teststore" + hex(6);
    private final String storePassword = "synthetic" + hex(12);
    private final List<Call> calls = new ArrayList<>();
    private final Deque<Step> script = new ArrayDeque<>();
    private int held;
    private int completed;
    /** Bumped by {@link #reset()}: an exchange of an earlier test that finishes late is not counted as completed. */
    private long generation;
    private CountDownLatch released = new CountDownLatch(1);

    private ControlledSslCommerz(Duration holdBound) throws IOException {
        this.holdBound = holdBound;
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 64);
        server.setExecutor(executor);
        server.createContext("/", this::handle);
        server.start();
    }

    /** A started stub whose {@code HOLD} gives up after {@code holdBound} (3 x the app's {@code provider-timeout}). */
    static ControlledSslCommerz start(Duration holdBound) throws IOException { return new ControlledSslCommerz(holdBound); }

    /** The stub origin, {@code http://127.0.0.1:<port>}: the {@code base-url} and the one allowed page origin. */
    String origin() { return "http://127.0.0.1:" + server.getAddress().getPort(); }

    String storeId() { return storeId; }
    String storePassword() { return storePassword; }

    /** The page URL a {@code SESSION} answer hands out for {@code sessionKey}. */
    String gatewayUrl(String sessionKey) { return origin() + GATEWAY_PATH + sessionKey; }

    /** Appends steps, consumed one per session call. */
    synchronized void script(Step... steps) { script.addAll(List.of(steps)); }

    synchronized List<Call> calls() { return List.copyOf(calls); }

    /** Calls whose {@code tran_id} is one of {@code references} or whose {@code cus_name} is {@code recipient}. */
    synchronized List<Call> calls(Collection<String> references, String recipient) {
        return calls.stream().filter(call -> references.contains(call.tranId())
                || (recipient != null && recipient.equals(call.field("cus_name")))).toList();
    }

    /** Waits until {@code count} {@code HOLD} calls since the last reset are held (recorded and waiting). */
    synchronized boolean awaitHeld(int count, Duration timeout) throws InterruptedException {
        return await(() -> held >= count, timeout);
    }

    /** Waits until {@code count} session exchanges since the last reset have finished, answered or not. */
    synchronized boolean awaitCompleted(int count, Duration timeout) throws InterruptedException {
        return await(() -> completed >= count, timeout);
    }

    /** Releases every held call and every later {@code HOLD} until the next reset. */
    synchronized void release() { released.countDown(); }

    /** Clears calls, script and counters, releases any held call and arms a fresh hold. */
    synchronized void reset() {
        released.countDown();
        released = new CountDownLatch(1);
        calls.clear();
        script.clear();
        held = 0;
        completed = 0;
        generation++;
    }

    private boolean await(java.util.function.BooleanSupplier condition, Duration timeout) throws InterruptedException {
        long deadline = System.nanoTime() + timeout.toNanos();
        while (!condition.getAsBoolean()) {
            long left = deadline - System.nanoTime();
            if (left <= 0) return false;
            TimeUnit.NANOSECONDS.timedWait(this, left);
        }
        return true;
    }

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            String path = exchange.getRequestURI().getPath();
            if ("POST".equals(exchange.getRequestMethod()) && SESSION_PATH.equals(path)) {
                session(exchange);
            } else if ("GET".equals(exchange.getRequestMethod()) && path.startsWith(GATEWAY_PATH)) {
                page(exchange, path.substring(GATEWAY_PATH.length()));
            } else {
                answer(exchange, 404, "text/plain", "");
            }
        }
    }

    private void session(HttpExchange exchange) throws IOException {
        long started;
        synchronized (this) {
            started = generation;
        }
        try {
            var form = decode(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            boolean credentialMatches = storeId.equals(form.get("store_id"))
                    && storePassword.equals(form.get("store_passwd"));
            form.remove("store_passwd");
            Step step;
            String sessionKey = hex(16);
            CountDownLatch gate;
            synchronized (this) {
                step = script.isEmpty() ? SESSION : script.removeFirst();
                boolean handsOutKey = switch (step.kind()) {
                    case SESSION, FOREIGN_URL, MALFORMED_NO_URL, HOLD, RUN_AFTER_RECEIPT -> true;
                    default -> false;
                };
                calls.add(new Call(Map.copyOf(form), credentialMatches, handsOutKey ? sessionKey : null));
                gate = released;
                if (step.kind() == Step.Kind.HOLD) held++;
                notifyAll();
            }
            switch (step.kind()) {
                case SESSION -> json(exchange, 200, success(gatewayUrl(sessionKey), sessionKey));
                case FOREIGN_URL -> json(exchange, 200, success(FOREIGN_ORIGIN + GATEWAY_PATH + sessionKey, sessionKey));
                case FAILED -> json(exchange, 200, "{\"status\":\"FAILED\",\"failedreason\":\"Synthetic store refusal\"}");
                case MALFORMED -> answer(exchange, 200, "text/html", "<html>synthetic, not JSON</html>");
                case MALFORMED_NO_URL -> json(exchange, 200, "{\"status\":\"SUCCESS\",\"sessionkey\":\"" + sessionKey + "\"}");
                case ERROR_5XX -> answer(exchange, 503, "text/plain", "");
                case ERROR_429 -> answer(exchange, 429, "text/plain", "");
                case ERROR_400_JSON -> json(exchange, 400, "{\"status\":\"INVALID_REQUEST\",\"failedreason\":\"Synthetic\"}");
                case HOLD -> {
                    try {
                        gate.await(holdBound.toMillis(), TimeUnit.MILLISECONDS);
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                    }
                    json(exchange, 200, success(gatewayUrl(sessionKey), sessionKey));
                }
                case RESET_AFTER_RECEIPT -> { /* closing before any response header drops the connection */ }
                case RUN_AFTER_RECEIPT -> {
                    step.callback().run();
                    json(exchange, 200, success(gatewayUrl(sessionKey), sessionKey));
                }
            }
        } catch (IOException ignored) {
            // The caller gave up (read timeout or a closed client); the call stays recorded.
        } finally {
            synchronized (this) {
                if (started == generation) completed++;
                notifyAll();
            }
        }
    }

    /** The static "Test payment gateway" page of a handed-out session: the received amount and currency, no buttons. */
    private void page(HttpExchange exchange, String sessionKey) throws IOException {
        Call call;
        synchronized (this) {
            call = calls.stream().filter(recorded -> sessionKey.equals(recorded.sessionKey())).findFirst().orElse(null);
        }
        if (call == null) {
            answer(exchange, 404, "text/plain", "");
            return;
        }
        answer(exchange, 200, "text/html; charset=utf-8", "<!DOCTYPE html><html><head><title>Test payment gateway"
                + "</title></head><body><h1>Test payment gateway</h1><p>" + call.field("total_amount") + " "
                + call.field("currency") + "</p></body></html>");
    }

    private static String success(String url, String sessionKey) {
        return "{\"status\":\"SUCCESS\",\"sessionkey\":\"" + sessionKey + "\",\"GatewayPageURL\":\"" + url + "\"}";
    }

    private static void json(HttpExchange exchange, int status, String body) throws IOException {
        answer(exchange, status, "application/json", body);
    }

    private static void answer(HttpExchange exchange, int status, String type, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", type);
        exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
        if (bytes.length > 0) exchange.getResponseBody().write(bytes);
    }

    /** Decodes {@code application/x-www-form-urlencoded}; a repeated field keeps its last value. */
    static Map<String, String> decode(String body) {
        var form = new LinkedHashMap<String, String>();
        if (body.isEmpty()) return form;
        for (String pair : body.split("&")) {
            int separator = pair.indexOf('=');
            String name = separator < 0 ? pair : pair.substring(0, separator);
            String value = separator < 0 ? "" : pair.substring(separator + 1);
            form.put(URLDecoder.decode(name, StandardCharsets.UTF_8), URLDecoder.decode(value, StandardCharsets.UTF_8));
        }
        return form;
    }

    private static String hex(int bytes) {
        byte[] random = new byte[bytes];
        RANDOM.nextBytes(random);
        return HexFormat.of().formatHex(random);
    }

    @Override
    public void close() {
        synchronized (this) { released.countDown(); }
        server.stop(0);
        executor.shutdownNow();
    }
}
