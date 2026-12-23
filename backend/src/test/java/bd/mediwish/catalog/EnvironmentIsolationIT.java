package bd.mediwish.catalog;

import bd.mediwish.auth.AuthProperties;
import bd.mediwish.environment.DatabaseEnvironmentClaim;
import bd.mediwish.environment.DeploymentEnvironment;
import bd.mediwish.storage.StorageProperties;
import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.EnvironmentTestApi.assertClaimRefused;
import static bd.mediwish.catalog.EnvironmentTestApi.changelogLocked;
import static bd.mediwish.catalog.EnvironmentTestApi.changesets;
import static bd.mediwish.catalog.EnvironmentTestApi.contents;
import static bd.mediwish.catalog.EnvironmentTestApi.files;
import static bd.mediwish.catalog.EnvironmentTestApi.holdClaimLock;
import static bd.mediwish.catalog.EnvironmentTestApi.identity;
import static bd.mediwish.catalog.EnvironmentTestApi.refusedStart;
import static bd.mediwish.catalog.EnvironmentTestApi.rows;
import static bd.mediwish.catalog.EnvironmentTestApi.tableExists;
import static bd.mediwish.catalog.MonitoringTestApi.OPS_A;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static bd.mediwish.environment.DeploymentEnvironment.TESTING;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 54 environment isolation through the real API: a locally simulated production instance P and a testing
 * instance T run side by side in-process, each on its own run schema (PostgreSQL 18, real Liquibase), storage namespace
 * ({@code it-prod-…} for P, {@code test-it-…} for T) and capture directory, with the shared harness JWT secret unless a
 * case says otherwise. Cases IT-54-01…05, CT-54-02, R-54-02/03 (R-54-03 is IT-54-03 tagged) and sanity S-54-01.
 * Release 1 is COD only, so no gateway or callback case exists.
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
class EnvironmentIsolationIT {
    private static final String ME = "/api/user/me";
    private static final String ACCOUNT_ORDERS = CheckoutApi.ACCOUNT_ORDERS;
    private static final String STAFF_ORDERS = CheckoutApi.STAFF_ORDERS + "?page=0";
    private static final String ALLOWED_ORIGIN = "http://127.0.0.1:3000";
    private static final String UNAUTHENTICATED = "AUTHENTICATION_REQUIRED";
    private static final String CHANGESET = "054-environment-identity";
    private static final Pattern REFRESH_COOKIE = Pattern.compile("MW_REFRESH=([A-Za-z0-9_-]{43});");
    private static final SecureRandom RANDOM = new SecureRandom();

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    // ---- IT-54-01 ----

    @Test
    @DisplayName("IT-54-01 @cross-23-54 @cross-26-54 @cross-15-54 testing activity leaves production's Orders, staff list, "
            + "work records, captures and objects unchanged")
    void testingActivityLeavesProductionUnchanged(CapturedOutput output) throws Exception {
        try (var p = Instance.start(PRODUCTION); var t = Instance.start(TESTING);
             var pImages = ProductImageTestApi.over(p.api().catalog());
             var tImages = ProductImageTestApi.over(t.api().catalog())) {
            // P holds data of its own, so an unchanged snapshot is not vacuous.
            p.notifications().guestOrder();
            NotificationTestApi.runOnce(p.app(), t0());
            assertThat(pImages.upload(p.checkout().admin(), p.checkout().product("10.00"), UUID.randomUUID(),
                    ProductImageTestApi.png(2, 2), "image/png", "t54-prod-image.png", Map.of()).statusCode())
                    .isEqualTo(201);
            var before = Snapshot.of(p);
            assertThat(before.captures()).isNotEmpty();
            assertThat(before.objects()).isNotEmpty();

            var customer = t.notifications().customer(false);
            var guest = t.notifications().guestOrder();
            var account = t.notifications().accountOrder(customer.actor());
            String product = t.checkout().product("11.00");
            UUID imageId = UUID.randomUUID();
            var uploaded = tImages.upload(t.checkout().admin(), product, imageId, ProductImageTestApi.png(2, 2),
                    "image/png", "t54-testing-image.png", Map.of());
            assertThat(uploaded.statusCode()).isEqualTo(201);
            NotificationTestApi.runOnce(t.app(), t0());

            for (var order : List.of(guest, account)) {
                var deliveries = NotificationTestApi.deliveries(t.database(), order.tracking());
                assertThat(deliveries).isNotEmpty();
                for (var delivery : deliveries) {
                    assertThat(NotificationTestApi.captured(t.captures(), delivery.channel(), delivery.dedupeKey()))
                            .as("T captured its own %s", delivery.channel()).hasSize(1);
                }
            }
            assertThat(tImages.object(product, imageId, "png").toAbsolutePath().normalize()).exists()
                    .startsWith(t.namespace());
            assertThat(Snapshot.of(p)).as("production snapshot").isEqualTo(before);

            String url = (String) json(uploaded).get("url");
            var crossing = pImages.publicImage("GET", url);
            var unknown = pImages.publicImage("GET", url.replace(imageId.toString(), UUID.randomUUID().toString()));
            assertThat(crossing.statusCode()).isEqualTo(404);
            assertThat(unknown.statusCode()).isEqualTo(404);
            assertThat(withoutRequestId(new String(crossing.body()), crossing))
                    .isEqualTo(withoutRequestId(new String(unknown.body()), unknown));

            var secrets = secrets(p, t);
            secrets.addAll(List.of(customer.actor().token(), t.checkout().admin().token(), guest.password(),
                    p.checkout().admin().token()));
            assertPrivate(output, secrets, p, t);
        }
    }

    /** What production staff and operators can read that test activity could inflate (section intro of the plan). */
    record Snapshot(long orders, String staffList, long outbox, long deliveries, List<String> captures,
                    List<String> objects) {
        static Snapshot of(Instance p) throws Exception {
            var staff = p.checkout().staffQueue(p.checkout().admin(), "?page=0");
            assertThat(staff.statusCode()).isEqualTo(200);
            return new Snapshot(p.checkout().count("orders"), staff.body(), p.checkout().count("outbox_events"),
                    p.checkout().count("notification_deliveries"), files(p.captures()), files(p.namespace()));
        }
    }

    // ---- IT-54-02 ----

    @Test
    @Tag("contract")
    @Tag("security")
    @DisplayName("IT-54-02 @cross-03-54 Bearer, refresh and guest-order credentials of the other environment are "
            + "refused both ways exactly like forged ones")
    void credentialsOfTheOtherEnvironmentAreRefusedLikeForgedOnes(CapturedOutput output) throws Exception {
        try (var p = Instance.start(PRODUCTION); var t = Instance.start(TESTING)) {
            var secrets = secrets(p, t);
            refusedAcross(p, t, secrets);
            refusedAcross(t, p, secrets);
            assertPrivate(output, secrets, p, t);
        }
    }

    private static void refusedAcross(Instance from, Instance to, List<String> secrets) throws Exception {
        var foreign = signIn(from);
        var receiver = signIn(to);
        var order = from.notifications().guestOrder();
        String grant = GuestOrderTrackingIT.open(from.checkout(), order.tracking(), order.password());
        secrets.addAll(List.of(foreign.token(), foreign.refresh(), receiver.token(), receiver.refresh(),
                order.password(), grant));

        String staffToken = from.checkout().admin().token();
        for (var request : List.of(List.of(ME, foreign.token()), List.of(ACCOUNT_ORDERS, foreign.token()),
                List.of(STAFF_ORDERS, staffToken))) {
            var crossing = get(to, request.get(0), request.get(1));
            var forged = get(to, request.get(0), forged(request.get(1)));
            assertError(crossing, 401, UNAUTHENTICATED);
            assertSameAnswer(crossing, forged);
        }

        long refreshRows = to.database().single("SELECT count(*) FROM user_session_refresh_tokens", Long.class);
        var crossingRefresh = protectedPost(to, "/api/auth/refresh", foreign.refresh());
        var forgedRefresh = protectedPost(to, "/api/auth/refresh", randomRefresh());
        assertError(crossingRefresh, 401, UNAUTHENTICATED);
        var cookies = crossingRefresh.headers().allValues("Set-Cookie");
        assertThat(cookies.size()).as("one Set-Cookie").isOne();
        assertThat(cookies.getFirst().startsWith("MW_REFRESH=;") && cookies.getFirst().contains("Max-Age=0"))
                .as("only the clearing cookie").isTrue();
        assertSameAnswer(crossingRefresh, forgedRefresh);

        protectedPost(to, "/api/auth/logout", foreign.refresh());
        assertThat(get(to, ME, receiver.token()).statusCode()).as("no receiving session revoked").isEqualTo(200);
        assertThat(to.database().single("SELECT count(*) FROM user_session_refresh_tokens", Long.class))
                .as("no refresh token issued").isEqualTo(refreshRows);

        var tracked = to.checkout().trackedOrder(grant);
        assertError(tracked, 401, UNAUTHENTICATED);
        assertThat(tracked.body()).doesNotContain(order.tracking());

        assertThat(get(from, ME, foreign.token()).statusCode()).as("own Bearer").isEqualTo(200);
        assertThat(get(from, STAFF_ORDERS, staffToken).statusCode()).as("own staff Bearer").isEqualTo(200);
        assertThat(from.checkout().trackedOrder(grant).statusCode()).as("own guest-order grant").isEqualTo(200);
    }

    // ---- IT-54-03 / R-54-03 ----

    @Test
    @Tag("recovery")
    @Tag("regression")
    @Tag("migration")
    @DisplayName("IT-54-03 R-54-03 @cross-26-54 a start against the other environment's schema is refused before "
            + "migration, changes nothing and leaves the owner restartable")
    void aStartAgainstTheOtherEnvironmentsSchemaIsRefusedBeforeMigration(CapturedOutput output) throws Exception {
        try (var p = Instance.start(PRODUCTION); var t = Instance.start(TESTING)) {
            workRecords(p);
            workRecords(t);
            assertThat(identity(p.database())).containsExactly("production");

            var testingOnP = new HashMap<>(CatalogTestApi.applicationProperties(p.database().applicationProperties(), 3));
            testingOnP.put("app.environment", "testing");
            testingOnP.put("app.notifications.capture-directory", t.captures().toString());
            assertMisroutedStartRefused(p, testingOnP, t.captures(), output);

            var productionOnT = new HashMap<>(CatalogTestApi.applicationProperties(
                    t.database().applicationProperties(PRODUCTION), 3));
            productionOnT.put("app.notifications.capture-directory", p.captures().toString());
            assertMisroutedStartRefused(t, productionOnT, p.captures(), output);
        }
    }

    /** Sent work (an Order through one worker pass, so deliveries exist) and unsent work (a second Order's outbox event). */
    private static void workRecords(Instance instance) throws Exception {
        instance.notifications().guestOrder();
        NotificationTestApi.runOnce(instance.app(), t0());
        instance.notifications().guestOrder();
    }

    /**
     * Stops the owner and, holding the owner schema's claim lock, starts the misrouted process: only the pre-Liquibase
     * check can refuse it with the rule; without it the start would block in the post-migration claim until
     * the socket timeout, which {@code assertClaimRefused} rejects. Then the owner restarts and serves.
     */
    private static void assertMisroutedStartRefused(Instance owner, Map<String, Object> misrouted, Path misroutedCaptures,
                                                    CapturedOutput output) throws Exception {
        var database = owner.database();
        owner.app().stop();
        long changesets = changesets(database);
        var rows = rows(database, "environment_identity", "outbox_events", "notification_deliveries");
        assertThat(rows).as("owner work records present")
                .anyMatch(row -> row.startsWith("outbox_events|")).anyMatch(row -> row.startsWith("notification_deliveries|"));
        var captures = files(misroutedCaptures);
        int mark = output.getAll().length();

        Throwable refused;
        try (var lock = holdClaimLock(database)) {
            refused = refusedStart(misrouted);
        }

        assertClaimRefused(refused);
        assertThat(changesets(database)).as("no changeset ran").isEqualTo(changesets);
        assertThat(rows(database, "environment_identity", "outbox_events", "notification_deliveries"))
                .as("owner identity and work records").isEqualTo(rows);
        assertThat(changelogLocked(database)).as("Liquibase lock left free").isFalse();
        assertThat(files(misroutedCaptures)).as("nothing captured").isEqualTo(captures);
        assertThat(output.getAll().substring(mark)).as("port never opened").doesNotContain("Tomcat started on");

        owner.app().restart();
        owner.api().today(DiscountTestApi.TODAY);
        assertThat(get(owner, STAFF_ORDERS, owner.checkout().admin().token()).statusCode()).as("owner serves again")
                .isEqualTo(200);
        assertThat(changesets(database)).as("no changeset ran again on restart").isEqualTo(changesets);
        assertThat(rows(database, "environment_identity", "outbox_events", "notification_deliveries"))
                .as("identity and work records kept through the restart").isEqualTo(rows);
    }

    // ---- IT-54-04 ----

    @Test
    @Tag("recovery")
    @DisplayName("IT-54-04 the post-migration claim waits on its schema's lock, then refuses a lost race or claims")
    void thePostMigrationClaimWaitsOnItsSchemaLock() throws Exception {
        // The database is declared first, so it closes last: the start has ended and its application is closed
        // (settle) before the schema is dropped, whichever assertion fails.
        try (var database = TestDatabase.create(); var executor = Executors.newSingleThreadExecutor()) {
            var lock = holdClaimLock(database);
            Future<TestApplication> start = executor.submit(() -> TestApplication.start(lockWaitingProperties(database)));
            try {
                try (lock) {
                    awaitBlockedClaim(database, start);
                    database.update("INSERT INTO environment_identity(id, environment) VALUES (1, 'testing')");
                }
                Throwable refused = catchThrowable(() -> start.get(60, TimeUnit.SECONDS));
                assertThat(refused).isInstanceOf(ExecutionException.class);
                assertClaimRefused(refused.getCause());
                assertThat(identity(database)).containsExactly("testing");
            } finally {
                settle(start);
            }
        }

        try (var database = TestDatabase.create(); var executor = Executors.newSingleThreadExecutor()) {
            var lock = holdClaimLock(database);
            Future<TestApplication> start = executor.submit(() -> TestApplication.start(lockWaitingProperties(database)));
            try {
                try (lock) {
                    awaitBlockedClaim(database, start);
                }
                start.get(60, TimeUnit.SECONDS);
                assertThat(identity(database)).containsExactly("production");
            } finally {
                settle(start);
            }
        }
    }

    /** The production variant with a 15 s socket timeout, so the bounded lock wait below never ends in a socket error. */
    private static Map<String, Object> lockWaitingProperties(TestDatabase database) {
        return CatalogTestApi.applicationProperties(database.applicationProperties(PRODUCTION), 15);
    }

    /**
     * Waits (up to 120 s, outside the waiter deadline) until changeset 054 is recorded, then (up to 10 s, inside the
     * 15 s socket timeout) until the claim's transaction lock on this schema's key waits in {@code pg_locks}.
     */
    private static void awaitBlockedClaim(TestDatabase database, Future<TestApplication> start) throws Exception {
        await(Duration.ofSeconds(120), Duration.ofMillis(100), start, "changeset " + CHANGESET + " recorded",
                () -> tableExists(database, "databasechangelog") && database.single(
                        "SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET) == 1);
        long lockClass = DatabaseEnvironmentClaim.LOCK_CLASS;
        await(Duration.ofSeconds(10), Duration.ofMillis(50), start, "claim waiting on its schema lock",
                () -> database.single("SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' "
                        + "AND database = (SELECT oid FROM pg_database WHERE datname = current_database()) "
                        + "AND classid::bigint = ? AND objid::bigint = (hashtext(?)::bigint & 4294967295) "
                        + "AND objsubid = 2 AND NOT granted", Long.class, lockClass, database.schema()) == 1);
    }

    private interface Condition { boolean holds() throws Exception; }

    private static void await(Duration limit, Duration every, Future<TestApplication> start, String label,
                              Condition condition) throws Exception {
        long deadline = System.nanoTime() + limit.toNanos();
        while (!condition.holds()) {
            if (start.isDone()) throw new AssertionError("the start ended before " + label, catchThrowable(start::get));
            if (System.nanoTime() >= deadline) throw new AssertionError(label + " not reached within " + limit);
            Thread.sleep(every.toMillis());
        }
    }

    /** Waits a bounded time for the start to end, whatever its outcome, then closes the application if it started. */
    private static void settle(Future<TestApplication> start) {
        try {
            start.get(30, TimeUnit.SECONDS).close();
        } catch (Exception ended) { /* refused, still running or failed: the caller's assertions report it */ }
    }

    // ---- IT-54-05 ----

    @Test
    @DisplayName("IT-54-05 @cross-03-54 the claim adds only start-time work: a signed-in read costs P and T the same "
            + "statements")
    void theClaimAddsOnlyStartTimeWork() throws Exception {
        try (var p = Instance.start(PRODUCTION); var t = Instance.start(TESTING)) {
            long pStatements = meStatements(p);
            long tStatements = meStatements(t);
            long pStart = restartMillis(p);
            long tStart = restartMillis(t);
            System.out.printf("T54 statements: me(P)=%d, me(T)=%d; restart ms: P=%d, T=%d%n",
                    pStatements, tStatements, pStart, tStart);
            assertThat(pStatements).as("a signed-in read runs statements").isPositive();
            assertThat(pStatements).as("P and T run the same statements").isEqualTo(tStatements);
        }
    }

    private static long meStatements(Instance instance) throws Exception {
        var user = signIn(instance);
        var statistics = instance.app().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        boolean originallyEnabled = statistics.isStatisticsEnabled();
        try {
            statistics.setStatisticsEnabled(true);
            statistics.clear();
            var response = get(instance, ME, user.token());
            long count = statistics.getPrepareStatementCount();
            assertThat(response.statusCode()).isEqualTo(200);
            return count;
        } finally {
            statistics.setStatisticsEnabled(originallyEnabled);
        }
    }

    private static long restartMillis(Instance instance) {
        long started = System.nanoTime();
        instance.app().restart();
        long millis = Duration.ofNanos(System.nanoTime() - started).toMillis();
        instance.api().today(DiscountTestApi.TODAY);
        return millis;
    }

    // ---- CT-54-02 ----

    @Test
    @Tag("contract")
    @DisplayName("CT-54-02 @cross-53-54 health shows no identity; the alert subject names it; a leftover monitoring "
            + "label is ignored")
    void healthHidesTheIdentityAndAlertsNameIt() throws Exception {
        try (var p = Instance.start(PRODUCTION);
             var t = MonitoringTestApi.start(Map.of("app.monitoring.alert-recipients", OPS_A,
                     "app.monitoring.environment", "production"))) {
            for (TestApplication application : List.of(p.app(), t.api.application())) {
                for (String group : List.of("liveness", "readiness")) {
                    var probe = application.send("GET", MonitoringTestApi.HEALTH + "/" + group, Map.of(), null);
                    assertThat(probe.statusCode()).isEqualTo(200);
                    assertThat(probe.body()).isEqualTo("{\"status\":\"UP\"}");
                }
            }
            for (var health : List.of(get(p, MonitoringTestApi.HEALTH, p.checkout().admin().token()), t.health())) {
                assertThat(health.statusCode()).as("Admin health").isEqualTo(200);
                assertThat(health.body()).doesNotContain("production", "testing");
            }

            var order = t.notifications.guestOrder();
            t.check(t.eventCreatedAt(order.tracking()).plus(t.monitoring().pendingAgeAlert()));

            assertThat(MonitoringTestApi.alertEmails()).singleElement().satisfies(email ->
                    assertThat(email.subject()).startsWith("Medi Wish testing: ").doesNotContain("production"));
        }
    }

    // ---- R-54-02 ----

    @Test
    @Tag("regression")
    @Tag("security")
    @DisplayName("R-54-02 @cross-03-54 with a shared JWT secret a production token and guest grant are still refused "
            + "on testing; with per-instance secrets too")
    void aSharedSecretDoesNotCarryProductionCredentialsIntoTesting() throws Exception {
        try (var p = Instance.start(PRODUCTION); var t = Instance.start(TESTING)) {
            assertThat(jwtSecret(p)).as("shared-secret precondition").isEqualTo(jwtSecret(t));
            var production = signIn(p);
            var testing = signIn(t);
            var order = p.notifications().guestOrder();
            String grant = GuestOrderTrackingIT.open(p.checkout(), order.tracking(), order.password());

            assertThat(get(p, ME, production.token()).statusCode()).as("live P session").isEqualTo(200);
            assertError(get(t, ME, production.token()), 401, UNAUTHENTICATED);
            assertThat(get(t, ME, testing.token()).statusCode()).as("T's own").isEqualTo(200);
            assertError(t.checkout().trackedOrder(grant), 401, UNAUTHENTICATED);

            t.app().restart(Map.of("app.auth.jwt-secret", randomSecret()));
            t.api().today(DiscountTestApi.TODAY);
            assertThat(jwtSecret(t)).isNotEqualTo(jwtSecret(p));
            assertError(get(t, ME, production.token()), 401, UNAUTHENTICATED);
            assertThat(get(t, ME, signIn(t).token()).statusCode()).as("T's own under its own secret").isEqualTo(200);
        }
    }

    // ---- S-54-01 ----

    @Test
    @Tag("sanity")
    @DisplayName("S-54-01 @cross-26-54 @cross-03-54 a testing Order is captured only on testing; a testing token is "
            + "refused on production")
    void aTestingOrderStaysOnTestingAndItsTokenIsRefusedOnProduction(CapturedOutput output) throws Exception {
        try (var p = Instance.start(PRODUCTION); var t = Instance.start(TESTING)) {
            var pCaptures = files(p.captures());
            var order = t.notifications().guestOrder();
            NotificationTestApi.runOnce(t.app(), t0());
            var deliveries = NotificationTestApi.deliveries(t.database(), order.tracking());
            assertThat(deliveries).isNotEmpty();
            for (var delivery : deliveries) {
                assertThat(NotificationTestApi.captured(t.captures(), delivery.channel(), delivery.dedupeKey())).hasSize(1);
            }
            assertThat(files(p.captures())).as("P capture unchanged").isEqualTo(pCaptures);

            var testing = signIn(t);
            var production = signIn(p);
            assertError(get(p, ME, testing.token()), 401, UNAUTHENTICATED);
            assertThat(get(p, ME, production.token()).statusCode()).isEqualTo(200);

            var secrets = secrets(p, t);
            secrets.addAll(List.of(testing.token(), testing.refresh(), production.token(), production.refresh(),
                    order.password()));
            assertPrivate(output, secrets, p, t);
        }
    }

    // ---- Instances and requests ----

    /** One locally simulated instance with its checkout and notification fixtures. */
    record Instance(DeploymentEnvironment environment, DiscountTestApi api, CheckoutApi checkout,
                    NotificationTestApi notifications, Path namespace) implements AutoCloseable {
        static Instance start(DeploymentEnvironment environment) throws Exception {
            var api = DiscountTestApi.start(environment, 3);
            try {
                var checkout = new CheckoutApi(api);
                var storage = api.application().bean(StorageProperties.class);
                return new Instance(environment, api, checkout, new NotificationTestApi(checkout),
                        Path.of(storage.localRoot(), storage.namespace()).toAbsolutePath().normalize());
            } catch (Exception failure) {
                api.close();
                throw failure;
            }
        }

        TestApplication app() { return api.application(); }
        TestDatabase database() { return api.database(); }
        Path captures() { return database().captureDirectory(); }

        @Override
        public void close() throws Exception { api.close(); }
    }

    /**
     * A signed-in Customer: the Bearer token and the refresh cookie value from the real login answer. Synthetic data is
     * prefixed {@code t54-p-}/{@code t54-t-} by environment.
     */
    record Signed(String token, String refresh) {}

    private static Signed signIn(Instance instance) throws Exception {
        String suffix = PublicCatalogIT.token();
        String label = instance.environment() == PRODUCTION ? "prod" : "testing";
        String username = "t54-" + label.charAt(0) + "-" + suffix;
        String password = "synthetic-pw-" + suffix;
        var headers = Map.of("Content-Type", "application/json");
        assertThat(instance.app().send("POST", "/api/auth/register", headers, encode(Map.of("username", username,
                "mobile", NotificationTestApi.mobile("018"), "email", "t54-" + label + "-" + suffix + "@example.test",
                "password", password))).statusCode()).isEqualTo(201);
        var login = instance.app().send("POST", "/api/auth/login", headers,
                encode(Map.of("identifier", username, "password", password)));
        assertThat(login.statusCode()).isEqualTo(200);
        var cookie = login.headers().allValues("Set-Cookie").stream().map(REFRESH_COOKIE::matcher)
                .filter(java.util.regex.Matcher::lookingAt).findFirst().orElseThrow();
        return new Signed((String) json(login).get("accessToken"), cookie.group(1));
    }

    private static HttpResponse<String> get(Instance instance, String path, String token) throws Exception {
        return instance.app().send("GET", path, Map.of("Authorization", "Bearer " + token), null);
    }

    /** A CSRF-protected auth POST carrying one refresh cookie, as the storefront sends it. */
    private static HttpResponse<String> protectedPost(Instance instance, String path, String refresh) throws Exception {
        String csrf = instance.checkout().csrf();
        return instance.app().send("POST", path, Map.of("Cookie", "MW_REFRESH=" + refresh + "; XSRF-TOKEN=" + csrf,
                "X-XSRF-TOKEN", csrf, "Origin", ALLOWED_ORIGIN), null);
    }

    /** The same header and claims with a signature from no key either instance holds. */
    private static String forged(String token) {
        byte[] signature = new byte[32];
        RANDOM.nextBytes(signature);
        return token.substring(0, token.lastIndexOf('.') + 1)
                + Base64.getUrlEncoder().withoutPadding().encodeToString(signature);
    }

    private static String randomRefresh() {
        byte[] value = new byte[32];
        RANDOM.nextBytes(value);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(value);
    }

    private static String randomSecret() {
        byte[] value = new byte[48];
        RANDOM.nextBytes(value);
        return Base64.getEncoder().encodeToString(value);
    }

    private static String jwtSecret(Instance instance) {
        return instance.app().bean(AuthProperties.class).jwtSecret();
    }

    /** No environment oracle: same status, Set-Cookie and body, apart from each response's own request ID. */
    private static void assertSameAnswer(HttpResponse<String> crossing, HttpResponse<String> forged) {
        assertThat(crossing.statusCode()).isEqualTo(forged.statusCode());
        // Compared without printing: a crossing answer that issued a cookie must not put its value in the report.
        assertThat(crossing.headers().allValues("Set-Cookie").equals(forged.headers().allValues("Set-Cookie")))
                .as("same Set-Cookie").isTrue();
        assertThat(withoutRequestId(crossing.body(), crossing)).isEqualTo(withoutRequestId(forged.body(), forged));
    }

    private static String withoutRequestId(String body, HttpResponse<?> response) {
        return body.replace(response.headers().firstValue("X-Request-ID").orElseThrow(), "<request-id>");
    }

    /** Both JWT secrets and both database passwords; callers add tokens, refresh cookies and guest passwords. */
    private static List<String> secrets(Instance... instances) {
        var secrets = new ArrayList<String>();
        for (var instance : instances) {
            secrets.add(jwtSecret(instance));
            secrets.add(String.valueOf(instance.database().applicationProperties().get("spring.datasource.password")));
        }
        return secrets;
    }

    /** No secret in the captured output, nor in either instance's capture files. */
    private static void assertPrivate(CapturedOutput output, List<String> secrets, Instance... instances)
            throws Exception {
        assertOmits("captured output", output.getAll(), secrets);
        for (var instance : instances) assertOmits("capture files", contents(instance.captures()), secrets);
    }
}
