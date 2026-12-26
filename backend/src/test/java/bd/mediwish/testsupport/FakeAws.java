package bd.mediwish.testsupport;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * S3 and the EC2 instance metadata service on one loopback port. The AWS SDK is pointed at it by its own system
 * properties, which {@link #close()} restores, so open it before the application and close it after. No test reaches
 * AWS. It records who signed each request and does not verify signatures.
 */
public final class FakeAws implements AutoCloseable {
    public static final String BUCKET = "t79-fake-bucket";
    /** Not a real region: if an endpoint override failed, the S3 host would not exist. */
    public static final String REGION = "zz-fake-1";
    /** In the body of every S3 error, to prove that none of it is passed on. */
    public static final String DETAIL = "FAKE_S3_DETAIL";
    /** The instance role's credentials and the metadata token, all synthetic. */
    public static final String ACCESS_KEY_ID = "ASIAFAKEROLET79KEYID";
    public static final String SECRET_ACCESS_KEY = "fake-role-secret-t79";
    public static final String SESSION_TOKEN = "fake-role-session-token-t79";
    public static final String METADATA_TOKEN = "fake-metadata-token-t79";
    /** A fault count that lasts until {@link #clearFaults()}. */
    public static final int ALWAYS = Integer.MAX_VALUE;

    private static final String METADATA = "METADATA";
    private static final String ROLES = "/latest/meta-data/iam/security-credentials/";
    private static final String ROLE = "t79-fake-role";

    /**
     * How a request fails to answer: nothing at all (a PUT has stored first), half of a GET body and then nothing, or a
     * GET body that drips, so that no single read times out.
     */
    public enum Stall { NO_ANSWER, HALF_BODY, DRIP }

    public record Request(String method, String path, String authorization, String securityToken) {
        public boolean isS3() { return !path.startsWith("/latest/"); }
    }

    private record Fault(Stall stall, int status, String code, AtomicInteger left) {}

    private final Map<String, byte[]> objects = new ConcurrentHashMap<>();
    private final List<Request> requests = new CopyOnWriteArrayList<>();
    private final Map<String, Fault> faults = new ConcurrentHashMap<>();
    private final Map<String, String> previousProperties = new HashMap<>();
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final HttpServer server;
    private final Path directory;
    private volatile CountDownLatch released = new CountDownLatch(1);

    private FakeAws() throws IOException {
        directory = Files.createTempDirectory("fake-aws-");
        server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0);
        server.createContext("/", this::handle);
        server.setExecutor(executor);
        server.start();
        // An IP address, never localhost: it makes the SDK send the bucket in the path.
        String endpoint = "http://127.0.0.1:" + server.getAddress().getPort();
        property("aws.endpointUrlS3", endpoint);
        property("aws.ec2MetadataServiceEndpoint", endpoint);
        // An inherited variable could otherwise switch the fake off.
        property("aws.ignoreConfiguredEndpointUrls", "false");
        property("aws.disableEc2Metadata", "false");
        // The developer's ~/.aws files never influence a test.
        property("aws.configFile", Files.createFile(directory.resolve("config")).toString());
        property("aws.sharedCredentialsFile", Files.createFile(directory.resolve("credentials")).toString());
    }

    public static FakeAws start() throws IOException {
        return new FakeAws();
    }

    /** The application settings that select this fake; the endpoint itself is no application setting. */
    public Map<String, Object> settings() {
        return Map.of("app.storage.provider", "s3", "app.storage.s3.bucket", BUCKET,
                "app.storage.s3.region", REGION);
    }

    /** Sets a system property until {@link #close()}, which restores what was there. */
    public void property(String name, String value) {
        if (!previousProperties.containsKey(name)) previousProperties.put(name, System.getProperty(name));
        System.setProperty(name, value);
    }

    /** The stored objects by request path, {@code /<bucket>/<object key>}; live, so a test can plant and remove. */
    public Map<String, byte[]> objects() {
        return objects;
    }

    /** Every request so far, to S3 and to the metadata service. */
    public List<Request> requests() {
        return List.copyOf(requests);
    }

    /** The next {@code times} S3 requests with this method are answered with this error and change nothing. */
    public void fail(String method, int status, String code, int times) {
        faults.put(method, new Fault(null, status, code, new AtomicInteger(times)));
    }

    /** The next {@code times} S3 requests with this method stall. */
    public void stall(String method, Stall stall, int times) {
        faults.put(method, new Fault(stall, 0, null, new AtomicInteger(times)));
    }

    /** The metadata service answers nothing until the faults are cleared. */
    public void stallMetadata() {
        stall(METADATA, Stall.NO_ANSWER, ALWAYS);
    }

    /** Ends every fault and lets the stalled requests go. */
    public void clearFaults() {
        faults.clear();
        var stalled = released;
        released = new CountDownLatch(1);
        stalled.countDown();
    }

    @Override
    public void close() throws IOException {
        previousProperties.forEach((name, value) -> {
            if (value == null) System.clearProperty(name);
            else System.setProperty(name, value);
        });
        released.countDown();
        server.stop(0);
        executor.close();
        Files.delete(directory.resolve("config"));
        Files.delete(directory.resolve("credentials"));
        Files.delete(directory);
    }

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            String method = exchange.getRequestMethod();
            String path = exchange.getRequestURI().getPath();
            var headers = exchange.getRequestHeaders();
            var request = new Request(method, path, headers.getFirst("Authorization"),
                    headers.getFirst("x-amz-security-token"));
            requests.add(request);
            byte[] body = exchange.getRequestBody().readAllBytes();
            if (request.isS3()) s3(exchange, method, path, body);
            else metadata(exchange, method, path);
        }
    }

    private void s3(HttpExchange exchange, String method, String path, byte[] body) throws IOException {
        Fault fault = take(method);
        if (fault != null && fault.stall() == Stall.NO_ANSWER && !method.equals("PUT")) {
            hold();
            return;
        }
        if (fault != null && fault.code() != null) {
            error(exchange, fault.status(), fault.code());
            return;
        }
        switch (method) {
            case "PUT" -> {
                String encoding = exchange.getRequestHeaders().getFirst("Content-Encoding");
                // The body must arrive as the plain bytes, and every write must be create-only.
                if (encoding != null && encoding.contains("aws-chunked")
                        || !"*".equals(exchange.getRequestHeaders().getFirst("If-None-Match"))) {
                    error(exchange, 400, "InvalidRequest");
                    return;
                }
                boolean created = objects.putIfAbsent(path, body) == null;
                if (fault != null) hold();
                else if (created) answer(exchange, 200, new byte[0]);
                else error(exchange, 412, "PreconditionFailed");
            }
            case "GET" -> {
                byte[] object = objects.get(path);
                if (object == null) error(exchange, 404, "NoSuchKey");
                else if (fault != null) {
                    exchange.sendResponseHeaders(200, object.length);
                    if (fault.stall() == Stall.DRIP) {
                        drip(exchange.getResponseBody(), object);
                    } else {
                        exchange.getResponseBody().write(object, 0, object.length / 2);
                        exchange.getResponseBody().flush();
                        hold();
                    }
                } else answer(exchange, 200, object);
            }
            case "DELETE" -> {
                objects.remove(path);
                answer(exchange, 204, new byte[0]);
            }
            default -> error(exchange, 405, "MethodNotAllowed");
        }
    }

    /** IMDSv2 only: everything but the token request answers 401 without the token. */
    private void metadata(HttpExchange exchange, String method, String path) throws IOException {
        if (take(METADATA) != null) {
            hold();
        } else if (method.equals("PUT") && path.equals("/latest/api/token")) {
            exchange.getResponseHeaders().set("x-aws-ec2-metadata-token-ttl-seconds", "21600");
            answer(exchange, 200, METADATA_TOKEN);
        } else if (!METADATA_TOKEN.equals(exchange.getRequestHeaders().getFirst("x-aws-ec2-metadata-token"))) {
            answer(exchange, 401, new byte[0]);
        } else if (path.equals(ROLES)) {
            answer(exchange, 200, ROLE);
        } else if (path.equals(ROLES + ROLE)) {
            Instant expiry = Instant.now().plus(Duration.ofHours(6)).truncatedTo(ChronoUnit.SECONDS);
            answer(exchange, 200, """
                    {"Code":"Success","Type":"AWS-HMAC","AccessKeyId":"%s","SecretAccessKey":"%s","Token":"%s",\
                    "Expiration":"%s"}""".formatted(ACCESS_KEY_ID, SECRET_ACCESS_KEY, SESSION_TOKEN, expiry));
        } else {
            answer(exchange, 404, new byte[0]);
        }
    }

    /** The fault for this request while its count lasts. */
    private Fault take(String method) {
        Fault fault = faults.get(method);
        if (fault == null || fault.left().getAndUpdate(n -> n == ALWAYS || n == 0 ? n : n - 1) == 0) return null;
        return fault;
    }

    /** Answers nothing more until the faults are cleared or the fake closes; the client gives up long before. */
    private void hold() {
        try {
            released.await();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    /**
     * One byte about every 300 ms. It ends after 30 bytes, about 9 s, so that a client with no overall time limit fails
     * a test instead of hanging it.
     */
    private void drip(OutputStream body, byte[] object) throws IOException {
        var release = released;
        try {
            for (int sent = 0; sent < Math.min(30, object.length); sent++) {
                body.write(object[sent]);
                body.flush();
                if (release.await(300, TimeUnit.MILLISECONDS)) return;
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    private static void error(HttpExchange exchange, int status, String code) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", "application/xml");
        answer(exchange, status, "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Error><Code>" + code
                + "</Code><Message>" + DETAIL + "</Message></Error>");
    }

    private static void answer(HttpExchange exchange, int status, String body) throws IOException {
        answer(exchange, status, body.getBytes(StandardCharsets.UTF_8));
    }

    private static void answer(HttpExchange exchange, int status, byte[] body) throws IOException {
        exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
        if (body.length > 0) exchange.getResponseBody().write(body);
    }
}
