package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CheckoutApi.passwordEmail;
import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.THROW;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNKNOWN;
import static bd.mediwish.catalog.GuestOrderTrackingIT.open;
import static bd.mediwish.catalog.GuestOrderTrackingIT.tracked;
import static bd.mediwish.catalog.NotificationTestApi.secretForms;
import static bd.mediwish.catalog.NotificationTestApi.seedCustomer;
import static bd.mediwish.catalog.NotificationTestApi.seedOrder;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.StaffOrderIT.detail;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 32 I1 (C1 to C9): a guest asks for the password just shown at checkout to be emailed to the address given at
 * checkout, on real PostgreSQL with Orders placed over HTTP and the controlled email provider. The worker is off except
 * in C3, so it never consumes an email script (guest Orders queue only SMS). Passwords and addresses are compared,
 * never printed.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestPasswordEmailIT {
    private static final String CHANGESET = "032-guest-password-email";
    private static final String TABLE = "guest_password_emails";
    private static final String PER_PAIR = "app.guest-orders.lookup-limits.per-tracking-number-and-client";
    private static final ResourceBundle MESSAGES = ResourceBundle.getBundle("messages", Locale.ROOT);

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private CatalogTestApi.Actor moderator;
    private String product;

    /** A placed guest Order, its browser session and what it was placed with; secrets kept out of {@code toString}. */
    record Placed(CheckoutApi.Guest guest, String tracking, String password, String email, boolean offered,
                  Map<String, Object> body) {
        @Override
        public String toString() {
            return "Placed[" + tracking + "]";
        }
    }

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        moderator = api.actor("MODERATOR");
        product = checkout.product("12.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    // IT-32: C1
    @Test
    @DisplayName("C1 with the option on, the send reaches only the checkout email once and records SENT without secrets")
    void theSendReachesTheCheckoutEmailOnceAndRecordsOnlyTheOutcome() throws Exception {
        checkout.setPasswordEmail(true);
        assertThat(checkout.passwordEmailOffered()).isTrue();
        String typed = "Guest." + PublicCatalogIT.token() + "@Example.TEST";
        var order = place(checkout, typed);
        String email = typed.toLowerCase(Locale.ROOT);
        assertThat(order.offered()).isTrue();
        assertThat(storedEmail(api.database(), order.tracking())).isEqualTo(email);
        var notifications = notificationRows(order.tracking());

        UUID command = UUID.randomUUID();
        var response = send(checkout, order, command);
        assertThat(outcome(response)).isEqualTo(Map.of("commandId", command.toString(), "outcome", "SENT",
                "replayed", false));
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        assertOmits(response, List.of(email, order.password(), canonical(order.password())));

        var calls = emailCalls();
        assertThat(calls).hasSize(1);
        var call = calls.getFirst();
        assertThat(call.recipient()).isEqualTo(email);
        assertThat(call.subject()).isEqualTo(MESSAGES.getString("guestPasswordEmail.subject"));
        assertThat(call.text()).contains(order.tracking(), order.password());
        assertThat(call.subject()).doesNotContain(order.password(), canonical(order.password()));

        var row = row(api.database(), command);
        assertThat(row).containsEntry("order", orderId(order.tracking())).containsEntry("version", 1)
                .containsEntry("state", "SENT").containsEntry("messageId", call.dedupeKey())
                .containsEntry("requestId", response.headers().firstValue("X-Request-ID").orElseThrow());
        assertThat(row.get("completedAt")).isNotNull();
        assertThat((String) row.get("messageId")).matches("[0-9A-HJKMNP-TV-Z]{20}");
        assertThat(columns(api.database(), TABLE)).containsExactlyInAnyOrder("id", "order_id", "credential_version",
                "message_id", "state", "requested_at", "completed_at", "request_id");
        assertThat(rowText(api.database(), command)).doesNotContainIgnoringCase(email)
                .doesNotContain(order.password(), canonical(order.password()), "argon2");
        assertThat(notificationRows(order.tracking())).as("no outbox or delivery work").isEqualTo(notifications);
    }

    // IT-32: C2
    @Test
    @DisplayName("C2 a refused or unavailable provider is FAILED, an unknown or throwing one UNKNOWN; the password works")
    void providerOutcomesMapToFailedOrUnknownAndThePasswordStillOpensTheOrder() throws Exception {
        checkout.setPasswordEmail(true);
        var first = place(checkout, email());
        var second = place(checkout, email());
        var cases = List.of(Map.entry(REJECT, "FAILED"), Map.entry(UNAVAILABLE, "FAILED"),
                Map.entry(UNKNOWN, "UNKNOWN"), Map.entry(THROW, "UNKNOWN"));
        for (int i = 0; i < cases.size(); i++) {
            var order = i < 2 ? first : second;
            ControlledNotificationProviders.script("EMAIL", cases.get(i).getKey());
            UUID command = UUID.randomUUID();
            var answer = outcome(send(checkout, order, command));
            assertThat(answer).as(cases.get(i).getKey().kind().name()).containsEntry("outcome", cases.get(i).getValue())
                    .containsEntry("replayed", false);
            assertThat(row(api.database(), command)).containsEntry("state", cases.get(i).getValue());
            open(checkout, order.tracking(), order.password());
        }
        assertThat(emailCalls()).hasSize(4);
    }

    // IT-32: C3
    @Test
    @DisplayName("C3 a send cut by a restart stays SENDING, is never resent, replays as UNKNOWN and leaks nothing")
    void aSendCutByARestartStaysSendingAndIsNeverResent(CapturedOutput output) throws Exception {
        try (var own = DiscountTestApi.start(3, ControlledNotificationProviders.class)) {
            // Immediate shutdown, so the restart below cuts the held request instead of waiting for it.
            own.application().restart(Map.of("server.shutdown", "immediate"));
            own.today(DiscountTestApi.TODAY);
            var ownCheckout = new CheckoutApi(own);
            ownCheckout.setPasswordEmail(true);
            String ownProduct = ownCheckout.product("12.00");
            var order = place(ownCheckout, ownProduct, email());
            UUID command = UUID.randomUUID();
            ControlledNotificationProviders.script("EMAIL", HOLD);
            var held = CompletableFuture.supplyAsync(() -> {
                try {
                    return send(ownCheckout, order, command);
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
            });
            var db = own.database();
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(15))).as("held").isTrue();
                assertThat(row(db, command)).containsEntry("state", "SENDING");
                // The shutdown interrupts the held call, which could still record its result before the pool closes;
                // refusing that one update makes the cut deterministic: the result is lost with the old process.
                db.update("CREATE FUNCTION mw_lose_result() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN "
                        + "RAISE EXCEPTION 'synthetic lost result'; END $$");
                db.update("CREATE TRIGGER mw_lose_result BEFORE UPDATE ON " + TABLE
                        + " FOR EACH ROW EXECUTE FUNCTION mw_lose_result()");
                own.application().restart(Map.of("app.notifications.worker-enabled", "true",
                        "app.notifications.poll-interval", "PT0.5S"));
                own.today(DiscountTestApi.TODAY);
            } finally {
                ControlledNotificationProviders.release();
                catchThrowable(() -> held.get(90, TimeUnit.SECONDS));
                db.update("DROP TRIGGER IF EXISTS mw_lose_result ON " + TABLE);
                db.update("DROP FUNCTION IF EXISTS mw_lose_result()");
            }
            assertThat(row(db, command)).containsEntry("state", "SENDING")
                    .containsEntry("completedAt", null);

            Thread.sleep(2_000); // several worker polls
            assertThat(emailCalls()).as("no resend").hasSize(1);
            var replay = outcome(send(ownCheckout, order, command));
            assertThat(replay).isEqualTo(Map.of("commandId", command.toString(), "outcome", "UNKNOWN",
                    "replayed", true));
            assertThat(emailCalls()).hasSize(1);
            open(ownCheckout, order.tracking(), order.password());

            var notifications = new NotificationTestApi(ownCheckout);
            assertThat(notifications.tablesContaining(secretForms(order.password()))).as("no table holds the password")
                    .isEmpty();
            assertThat(rowText(own.database(), command)).doesNotContain("argon2").doesNotContainIgnoringCase(
                    order.email());
            var secrets = new ArrayList<>(secretForms(order.password()));
            secrets.addAll(List.of("$argon2id", order.email()));
            ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
        }
    }

    // IT-32: C4
    @Test
    @DisplayName("C4 the same command twice, in turn or at once, sends once; on another Order it is a conflict")
    void theSameCommandSendsOnceAndBelongsToOneOrder() throws Exception {
        checkout.setPasswordEmail(true);
        var order = place(checkout, email());
        UUID command = UUID.randomUUID();
        assertThat(outcome(send(checkout, order, command))).containsEntry("outcome", "SENT")
                .containsEntry("replayed", false);
        assertThat(outcome(send(checkout, order, command))).containsEntry("outcome", "SENT")
                .containsEntry("replayed", true);
        assertThat(emailCalls()).hasSize(1);

        UUID raced = UUID.randomUUID();
        var start = new CountDownLatch(1);
        var answers = new ArrayList<Future<HttpResponse<String>>>();
        try (var pool = Executors.newFixedThreadPool(2)) {
            for (int i = 0; i < 2; i++) answers.add(pool.submit(() -> {
                start.await();
                return send(checkout, order, raced);
            }));
            start.countDown();
            var outcomes = new ArrayList<Map<String, Object>>();
            for (var answer : answers) outcomes.add(outcome(answer.get(30, TimeUnit.SECONDS)));
            assertThat(outcomes).extracting(o -> o.get("replayed")).containsExactlyInAnyOrder(false, true);
            assertThat(outcomes).filteredOn(o -> Boolean.FALSE.equals(o.get("replayed"))).singleElement()
                    .satisfies(o -> assertThat(o).containsEntry("outcome", "SENT"));
        }
        assertThat(emailCalls()).hasSize(2);
        assertThat(api.database().single("SELECT count(*) FROM " + TABLE + " WHERE order_id = ?::uuid", Long.class,
                orderId(order.tracking()))).isEqualTo(2);

        var other = place(checkout, email());
        assertError(send(checkout, other, command), 409, "ID_CONFLICT");
        assertThat(emailCalls()).hasSize(2);
    }

    // IT-32: C5
    @Test
    @DisplayName("C5 three sends per Order, then 429; the lookup limiter is shared with Ticket 30")
    void threeSendsPerOrderAndTheSharedLookupLimiter() throws Exception {
        checkout.setPasswordEmail(true);
        var order = place(checkout, email());
        for (int i = 0; i < 3; i++) assertThat(outcome(send(checkout, order, UUID.randomUUID())))
                .containsEntry("outcome", "SENT");
        assertError(send(checkout, order, UUID.randomUUID()), 429, "TOO_MANY_ATTEMPTS");
        assertThat(emailCalls()).hasSize(3);
        assertThat(api.database().single("SELECT count(*) FROM " + TABLE + " WHERE order_id = ?::uuid", Long.class,
                orderId(order.tracking()))).isEqualTo(3);
        open(checkout, order.tracking(), order.password());

        ControlledNotificationProviders.reset();
        try {
            api.application().restart(Map.of(PER_PAIR, "2"));
            api.today(DiscountTestApi.TODAY);
            var limited = place(checkout, email());
            open(checkout, limited.tracking(), limited.password());
            assertThat(outcome(send(checkout, limited, UUID.randomUUID()))).containsEntry("outcome", "SENT");
            assertError(send(checkout, limited, UUID.randomUUID()), 429, "TOO_MANY_ATTEMPTS");
            assertError(checkout.lookupGuest(limited.tracking(), limited.password()), 429, "TOO_MANY_ATTEMPTS");
            assertThat(emailCalls()).hasSize(1);
        } finally {
            api.application().restart(Map.of(PER_PAIR, "1000"));
            api.today(DiscountTestApi.TODAY);
        }
    }

    // IT-32: C6
    @Test
    @DisplayName("C6 the option off, or no checkout email, makes the send unavailable without a call")
    void theOptionOffOrNoEmailIsUnavailable() throws Exception {
        checkout.setPasswordEmail(true);
        var turnedOff = place(checkout, email());
        var withoutEmail = place(checkout, null);
        assertThat(turnedOff.offered()).isTrue();
        assertThat(withoutEmail.offered()).as("no email, no offer").isFalse();
        assertThat(storedEmail(api.database(), withoutEmail.tracking())).isNull();
        assertError(send(checkout, withoutEmail, UUID.randomUUID()), 409, "PASSWORD_EMAIL_UNAVAILABLE");

        checkout.setPasswordEmail(false);
        assertThat(checkout.passwordEmailOffered()).isFalse();
        assertError(send(checkout, turnedOff, UUID.randomUUID()), 409, "PASSWORD_EMAIL_UNAVAILABLE");
        var placedOff = place(checkout, email());
        assertThat(placedOff.offered()).isFalse();
        assertThat(storedEmail(api.database(), placedOff.tracking())).as("a valid email is kept").isNotNull();
        assertError(send(checkout, placedOff, UUID.randomUUID()), 409, "PASSWORD_EMAIL_UNAVAILABLE");

        assertThat(emailCalls()).isEmpty();
        for (var order : List.of(turnedOff, withoutEmail, placedOff)) {
            assertThat(api.database().single("SELECT count(*) FROM " + TABLE + " WHERE order_id = ?::uuid",
                    Long.class, orderId(order.tracking()))).isZero();
        }
    }

    // IT-32: C7
    @Test
    @DisplayName("C7 only the placing session with the current password of a guest Order may send")
    void onlyThePlacingSessionWithTheCurrentPasswordMaySend() throws Exception {
        checkout.setPasswordEmail(true);
        var order = place(checkout, email());
        var body = passwordEmail(UUID.randomUUID(), order.tracking(), order.password());

        var noBinding = CheckoutApi.csrfHeaders(order.guest().csrf(), null);
        noBinding.put("Content-Type", "application/json");
        assertError(api.application().send("POST", CheckoutApi.PASSWORD_EMAIL, noBinding,
                PublicCartQuoteIT.encode(body)), 403, "ACCESS_DENIED");
        var noCsrf = new HashMap<String, String>();
        noCsrf.put("Cookie", "MW_GUEST_CHECKOUT=" + order.guest().binding());
        noCsrf.put("Content-Type", "application/json");
        assertError(api.application().send("POST", CheckoutApi.PASSWORD_EMAIL, noCsrf,
                PublicCartQuoteIT.encode(body)), 403, "ACCESS_DENIED");
        assertError(checkout.sendPasswordEmail(checkout.guest(), body), 401, "AUTHENTICATION_FAILED");

        String accountTracking = accountTracking();
        assertError(checkout.sendPasswordEmail(order.guest(),
                passwordEmail(UUID.randomUUID(), accountTracking, order.password())), 401, "AUTHENTICATION_FAILED");
        assertError(checkout.sendPasswordEmail(order.guest(),
                passwordEmail(UUID.randomUUID(), order.tracking(), wrongPassword(order.password()))), 401,
                "AUTHENTICATION_FAILED");

        var regenerated = GuestPasswordRegenerationIT.result(checkout.regenerateGuestPassword(moderator,
                orderId(order.tracking()), GuestPasswordRegenerationIT.command(UUID.randomUUID(), 1,
                        List.of("ADDRESS"), "VERIFIED", "Caller confirmed the address.")));
        assertError(send(checkout, order, UUID.randomUUID()), 401, "AUTHENTICATION_FAILED");
        assertThat(emailCalls()).isEmpty();
        UUID command = UUID.randomUUID();
        assertThat(outcome(checkout.sendPasswordEmail(order.guest(),
                passwordEmail(command, order.tracking(), regenerated.password())))).containsEntry("outcome", "SENT");
        assertThat(row(api.database(), command)).containsEntry("version", 2);
        assertThat(emailCalls()).singleElement().satisfies(call -> assertThat(call.text())
                .contains(regenerated.password()).doesNotContain(order.password()));
    }

    // IT-32: C8
    @Test
    @DisplayName("C8 the changeset applies empty and as an upgrade, and its CHECKs hold; old placements replay")
    void theChangesetAppliesAndItsChecksHold() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, Upto.BEFORE_CHANGESET);
            assertThat(columns(db, TABLE)).as("no table before the changeset").isEmpty();
            UUID customer = seedCustomer(db, "upgrade." + PublicCatalogIT.token() + "@example.test");
            String guestTracking;
            String accountTracking;
            try (var connection = db.connect()) {
                guestTracking = seedOrder(connection, null, t0());
                accountTracking = seedOrder(connection, customer, t0());
            }
            var tables = List.of("orders", "order_lines", "outbox_events", "users");
            var before = new HashMap<String, List<String>>();
            for (String table : tables) before.put(table, rows(db, table));

            migrate(db, Upto.THROUGH_CHANGESET);
            for (String table : tables) assertThat(rows(db, table)).as(table).isEqualTo(before.get(table));
            assertThat(db.single("SELECT count(*) FROM orders WHERE guest_email IS NOT NULL", Long.class)).isZero();
            assertThat(db.query("SELECT r::text FROM store_settings r", r -> r.getString(1)))
                    .containsExactly("(1,f,,)");
            assertThat(db.single("SELECT count(*) FROM " + TABLE, Long.class)).isZero();
            migrate(db, Upto.ALL);
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            migrate(db, Upto.ALL);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).as("a rerun is a no-op")
                    .isEqualTo(applied);

            UUID guestOrder = db.single("SELECT id FROM orders WHERE tracking_number = ?", UUID.class, guestTracking);
            assertThat(db.update("UPDATE orders SET guest_email = 'guest@example.test' WHERE id = ?", guestOrder))
                    .isOne();
            assertRefused(() -> db.update("UPDATE orders SET guest_email = 'x@example.test' WHERE tracking_number = ?",
                    accountTracking), "23514");
            assertRefused(() -> db.update("INSERT INTO store_settings (id) VALUES (2)"), "23514");
            assertRefused(() -> db.update("INSERT INTO store_settings (id) VALUES (1)"), "23505");
            assertThat(insertEmail(db, guestOrder, "A".repeat(20), "SENDING", null)).isOne();
            assertThat(insertEmail(db, guestOrder, "B".repeat(20), "SENT", OffsetDateTime.now())).isOne();
            assertRefused(() -> insertEmail(db, guestOrder, "C".repeat(20), "QUEUED", OffsetDateTime.now()), "23514");
            assertRefused(() -> insertEmail(db, guestOrder, "D".repeat(20), "SENDING", OffsetDateTime.now()), "23514");
            assertRefused(() -> insertEmail(db, guestOrder, "E".repeat(20), "FAILED", null), "23514");
            assertRefused(() -> insertEmail(db, guestOrder, "A".repeat(20), "SENT", OffsetDateTime.now()), "23505");
            assertRefused(() -> insertEmail(db, UUID.randomUUID(), "F".repeat(20), "SENT", OffsetDateTime.now()),
                    "23503");
        }

        // A placement without an email keeps its pre-032 fingerprint (the unit vector), so it still replays; one with
        // an email replays only with the same email.
        checkout.setPasswordEmail(true);
        var plain = place(checkout, null);
        CheckoutApi.placed(checkout.placeGuest(plain.guest(), plain.body()), 200, false);
        var withEmail = place(checkout, email());
        CheckoutApi.placed(checkout.placeGuest(withEmail.guest(), withEmail.body()), 200, false);
        var changed = new LinkedHashMap<>(withEmail.body());
        changed.put("email", email());
        assertThat(checkout.placeGuest(withEmail.guest(), changed).statusCode()).isEqualTo(409);
    }

    // IT-32: C9
    @Test
    @DisplayName("C9 no projection of the Order carries the checkout email")
    void noProjectionCarriesTheCheckoutEmail() throws Exception {
        checkout.setPasswordEmail(true);
        var order = place(checkout, email());
        var answers = new ArrayList<HttpResponse<String>>();
        answers.add(checkout.placeGuest(order.guest(), order.body()));
        String cookie = open(checkout, order.tracking(), order.password());
        var current = checkout.trackedOrder(cookie);
        tracked(current);
        answers.add(current);
        var staff = checkout.staffDetail(moderator, orderId(order.tracking()));
        detail(staff);
        answers.add(staff);
        var mobile = (String) ((Map<?, ?>) order.body().get("address")).get("mobile");
        var search = checkout.staffGuestSearch(moderator, Map.of("mobile", mobile));
        assertThat(search.statusCode()).isEqualTo(200);
        assertThat(search.body()).contains(order.tracking());
        answers.add(search);
        for (var answer : answers) assertOmits(answer, List.of(order.email(), "guestEmail", "guest_email"));
    }

    // ---- Helpers ----

    private Placed place(CheckoutApi on, String email) throws Exception {
        return place(on, product, email);
    }

    /** A guest placement from a fresh browser session, with the checkout email when given. */
    static Placed place(CheckoutApi on, String product, String email) throws Exception {
        var guest = on.guest();
        var lines = List.of(line(product, 1));
        var body = CheckoutApi.body(UUID.randomUUID(), lines, CheckoutApi.address(), on.expectedTotal(lines));
        if (email != null) body.put("email", email);
        var answer = CheckoutApi.placed(on.placeGuest(guest, body), 201, true);
        return new Placed(guest, CheckoutApi.trackingNumber(answer), (String) answer.get("guestPassword"),
                email == null ? null : email.toLowerCase(Locale.ROOT), (Boolean) answer.get("passwordEmail"), body);
    }

    static String email() {
        return "guest." + PublicCatalogIT.token().toLowerCase(Locale.ROOT) + "@example.test";
    }

    static HttpResponse<String> send(CheckoutApi on, Placed order, UUID command) throws Exception {
        return on.sendPasswordEmail(order.guest(), passwordEmail(command, order.tracking(), order.password()));
    }

    /** A {@code 200} send answer: exactly the three contract keys. */
    static Map<String, Object> outcome(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("send status").isEqualTo(200);
        var body = json(response);
        assertThat(body.keySet()).containsExactly("commandId", "outcome", "replayed");
        return body;
    }

    static List<ControlledNotificationProviders.Call> emailCalls() {
        return ControlledNotificationProviders.calls().stream().filter(call -> call.channel().equals("EMAIL")).toList();
    }

    private static String canonical(String password) {
        return password.replace("-", "");
    }

    private static String wrongPassword(String password) {
        char first = password.charAt(0);
        return (first == 'A' ? 'B' : 'A') + password.substring(1);
    }

    private String accountTracking() throws Exception {
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(product, 1));
        checkout.fillCart(customer, lines);
        return CheckoutApi.trackingNumber(CheckoutApi.placed(checkout.placeAccount(customer,
                checkout.body(UUID.randomUUID(), lines)), 201, false));
    }

    private String orderId(String tracking) throws SQLException {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    static String storedEmail(TestDatabase db, String tracking) throws SQLException {
        return db.single("SELECT guest_email FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    /** Outbox and delivery rows of one Order as text. */
    private List<String> notificationRows(String tracking) throws SQLException {
        var rows = new ArrayList<>(api.database().query("SELECT e::text FROM outbox_events e JOIN orders o "
                + "ON o.id = e.order_id WHERE o.tracking_number = ? ORDER BY 1", r -> r.getString(1), tracking));
        rows.addAll(api.database().query("SELECT d::text FROM notification_deliveries d JOIN outbox_events e "
                + "ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ? "
                + "ORDER BY 1", r -> r.getString(1), tracking));
        return rows;
    }

    /** The outcome row of a command. */
    static Map<String, Object> row(TestDatabase db, UUID command) throws SQLException {
        return db.query("SELECT order_id::text, credential_version, message_id, state, completed_at, request_id "
                + "FROM " + TABLE + " WHERE id = ?", r -> {
                    var row = new HashMap<String, Object>();
                    row.put("order", r.getString(1));
                    row.put("version", r.getInt(2));
                    row.put("messageId", r.getString(3));
                    row.put("state", r.getString(4));
                    row.put("completedAt", r.getObject(5, OffsetDateTime.class));
                    row.put("requestId", r.getString(6));
                    return (Map<String, Object>) row;
                }, command).getFirst();
    }

    static String rowText(TestDatabase db, UUID command) throws SQLException {
        return db.single("SELECT r::text FROM " + TABLE + " r WHERE id = ?", String.class, command);
    }

    private static int insertEmail(TestDatabase db, UUID order, String messageId, String state,
                                   OffsetDateTime completedAt) throws SQLException {
        return db.update("INSERT INTO " + TABLE + " (id, order_id, credential_version, message_id, state, "
                + "requested_at, completed_at) VALUES (?, ?, 1, ?, ?, now(), ?)", UUID.randomUUID(), order, messageId,
                state, completedAt);
    }

    private interface Write { int run() throws SQLException; }

    private static void assertRefused(Write write, String sqlState) {
        assertThatThrownBy(write::run).isInstanceOf(SQLException.class)
                .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo(sqlState));
    }

    private static List<String> columns(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? AND table_name = ?",
                r -> r.getString(1), db.schema(), table);
    }

    /** Every row as text, without the {@code guest_email} the changeset adds as null. */
    private static List<String> rows(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT (to_jsonb(r) - 'guest_email')::text FROM " + table + " r ORDER BY 1",
                r -> r.getString(1));
    }

    /** How far {@link #migrate} applies the changelog, relative to 032 found by its own id. */
    private enum Upto { BEFORE_CHANGESET, THROUGH_CHANGESET, ALL }

    /**
     * As {@code GuestPasswordRegenerationIT}, but the upgrade comparison stops right after 032, so later changesets
     * that add their own {@code orders} columns (037, 040) do not change what 032 promises about existing rows.
     */
    private static void migrate(TestDatabase db, Upto upto) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(); var connection = db.connect()) {
            var target = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(db.schema());
            target.setLiquibaseSchemaName(db.schema());
            try (var migrations = new Liquibase("db/changelog/db.changelog-master.yaml", resources, target)) {
                if (upto != Upto.ALL) {
                    var changes = migrations.listUnrunChangeSets(new Contexts(), new LabelExpression());
                    int index = 0;
                    while (index < changes.size() && !changes.get(index).getId().equals(CHANGESET)) index++;
                    assertThat(index).isLessThan(changes.size());
                    int count = upto == Upto.BEFORE_CHANGESET ? index : index + 1;
                    migrations.update(count, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
