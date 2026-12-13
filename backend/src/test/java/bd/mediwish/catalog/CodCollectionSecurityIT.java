package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.CodCollectionTestApi.collectionPath;
import static bd.mediwish.catalog.CodCollectionTestApi.entries;
import static bd.mediwish.catalog.CodCollectionTestApi.minuteText;
import static bd.mediwish.catalog.CodCollectionTestApi.recordBody;
import static bd.mediwish.catalog.CodCollectionTestApi.text;
import static bd.mediwish.catalog.CodCollectionTestApi.voidBody;
import static bd.mediwish.catalog.CodCollectionTestApi.voidPath;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 IT-42-05 (AC1, AC5, AC6): the single owner of the collection denied-path matrix on real PostgreSQL.
 * Anonymous and signed-out callers get {@code 401}; Customers (the Order's owner included) and DeliveryPeople
 * {@code 403}; a demoted Moderator's old token {@code 401}; every body deviation and the note rule {@code 400}; the body
 * limit, media type and path forms as Tickets 40 and 41; markup in a note or reason is stored and shown literally to
 * staff only; the logs hold no amount, note, reason, recipient, contents, Tracking Number or token. Every refusal
 * writes nothing and is paired with an accepted command (positive control).
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-42-05 collection security (@cross-03-42, @cross-08-42)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CodCollectionSecurityIT {
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";
    private static final String JSON = "application/json";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-42-05: 401 and 403 on both routes
    @Test
    void routeLevelRefusalsWriteNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var owner = notifications.customer(false).actor();
        String due = collections.deliveredOrder(PLAIN, owner, moderator, d1).id();
        String collected = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        var before = List.of(collections.written(due), collections.written(collected));

        assertBothRoutes(null, due, collected, 401, "AUTHENTICATION_REQUIRED");
        var signedOut = dispatch.person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        assertBothRoutes(signedOut.session(), due, collected, 401, "AUTHENTICATION_REQUIRED");

        assertBothRoutes(owner, due, collected, 403, "ACCESS_DENIED");
        assertBothRoutes(dispatch.person("CUSTOMER").session(), due, collected, 403, "ACCESS_DENIED");
        assertBothRoutes(d1.session(), due, collected, 403, "ACCESS_DENIED");
        assertBothRoutes(d2.session(), due, collected, 403, "ACCESS_DENIED");

        var demoted = dispatch.person("MODERATOR");
        dispatch.changeRole(admin, demoted.id(), "CUSTOMER");
        assertBothRoutes(demoted.session(), due, collected, 401, "AUTHENTICATION_REQUIRED");

        assertThat(List.of(collections.written(due), collections.written(collected))).as("refusals write nothing")
                .isEqualTo(before);
        collections.recorded(moderator, due, null, null);                                 // positive controls
        assertThat(collections.voidCollection(admin, collected, review.version(collected), REASON).statusCode())
                .isEqualTo(200);
    }

    // IT-42-05: the record body, field by field (C2)
    @Test
    void theRecordBodyIsExactAndEveryFieldIsChecked() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        String amount = text(payable);
        String at = minuteText(collections.deliveredMinute(id));
        var before = collections.written(id);

        var bodies = new ArrayList<Object>();
        bodies.add(without(recordBody(version, amount, at, null), "note"));
        bodies.add(without(recordBody(version, amount, at, null), "version"));
        bodies.add(without(recordBody(version, amount, at, null), "amount"));
        bodies.add(without(recordBody(version, amount, at, null), "collectedAt"));
        for (String key : List.of("state", "actor", "collected", "refund", "recordedAt")) {
            var extra = recordBody(version, amount, at, null);
            extra.put(key, "x");
            bodies.add(extra);
        }
        for (Object value : new Object[]{-1, "1", 1.5, null, List.of(1)}) {
            var body = recordBody(version, amount, at, null);
            body.put("version", value);
            bodies.add(body);
        }
        for (Object value : new Object[]{"0", "0.00", "-1", "1.234", "0316", " 316", "316 ", "1e3", "1,000", "+5",
                ".5", "5.", "", "NaN", "123456789012", "123456789012.00", 316, 316.5, null, List.of("1")}) {
            bodies.add(recordBody(version, value, at, null));
        }
        for (Object value : new Object[]{"2026-12-10T08:15:00+06:00", "2026-12-10T08:15:00", "2026-12-10T08:15:00.1234567Z",
                "2026-12-10T24:00:00Z", "2026-12-10T23:59:60Z", "2026-12-10T08:60:00Z", "2026-02-30T08:15:00Z",
                "2026-12-10", "", " ", 1_765_000_000, null}) {
            bodies.add(recordBody(version, amount, value, null));
        }
        for (Object value : new Object[]{"", "   ", "\n", "x".repeat(501), "a\u0007b", "a\tb", "a\rb", 7, List.of("x")}) {
            bodies.add(recordBody(version, amount, at, value));
        }
        bodies.add("{\"version\":" + version + ",\"amount\":\"" + amount + "\",\"collectedAt\":\"" + at
                + "\",\"note\":\"\\uD800 lone\"}");
        bodies.addAll(List.of("{}", "[]", "null", "not json", "{\"version\":", "[" + version + "]", "0"));
        for (Object body : bodies) {
            assertError(collections.recordCollection(moderator, id, body), 400, "INVALID_REQUEST");
        }
        assertThat(collections.written(id)).as("nothing stored").isEqualTo(before);
        assertThat(review.version(id)).isEqualTo(version);

        // Positive control: a 500-unit note (an astral character counts as two units) with the amount differing.
        String longest = "📦" + "n".repeat(498);
        assertThat(collections.recordCollection(moderator, id, version, payable.add(BigDecimal.ONE),
                collections.deliveredMinute(id), longest).statusCode()).isEqualTo(200);
        assertThat(collections.collectionRows(id)).singleElement()
                .satisfies(row -> assertThat(row.note()).isEqualTo(longest));
    }

    // IT-42-05: the note rule of OD5 does not leak the amount and does not hide a valid record
    @Test
    void aDifferingAmountWithoutANoteIsRefusedWithoutEchoingTheAmount() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        var at = collections.deliveredMinute(id);
        var before = collections.written(id);
        for (BigDecimal sent : List.of(payable.subtract(new BigDecimal("0.01")), payable.add(new BigDecimal("4271.35")))) {
            var answer = collections.recordCollection(moderator, id, version, sent, at, null);
            assertError(answer, 400, "INVALID_REQUEST");
            assertOmits(answer, List.of(text(sent)));
        }
        assertThat(collections.written(id)).isEqualTo(before);
        assertThat(collections.recordCollection(moderator, id, version, payable.add(new BigDecimal("4271.35")), at,
                NOTE).statusCode()).isEqualTo(200);
    }

    // IT-42-05: the void body (C3)
    @Test
    void theVoidBodyIsExactAndTheReasonIsChecked() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var before = collections.written(id);

        var bodies = new ArrayList<Object>();
        bodies.add(without(voidBody(version, REASON), "reason"));
        bodies.add(without(voidBody(version, REASON), "version"));
        var extra = voidBody(version, REASON);
        extra.put("amount", "1.00");
        bodies.add(extra);
        for (Object value : new Object[]{-1, "1", 1.5, null}) {
            var body = voidBody(version, REASON);
            body.put("version", value);
            bodies.add(body);
        }
        for (Object value : new Object[]{"", "   ", "\n", "x".repeat(501), "a\u0007b", "a\tb", 7, null, List.of("x")}) {
            bodies.add(voidBody(version, value));
        }
        bodies.add("{\"version\":" + version + ",\"reason\":\"\\uD800 lone\"}");
        bodies.addAll(List.of("{}", "[]", "null", "not json", "{\"version\":"));
        for (Object body : bodies) {
            assertError(collections.voidCollection(moderator, id, body), 400, "INVALID_REQUEST");
        }
        assertThat(collections.written(id)).isEqualTo(before);
        assertThat(collections.voidCollection(moderator, id, version, "x".repeat(500)).statusCode()).isEqualTo(200);
    }

    // IT-42-05: size limit, media type and path forms (as Tickets 40 and 41)
    @Test
    void limitMediaTypeAndPathFormsAreBounded() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String due = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        String collected = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        var before = List.of(collections.written(due), collections.written(collected));
        String at = minuteText(collections.deliveredMinute(due));
        String pad = "x".repeat(17_000);

        assertError(collections.recordCollection(moderator, due, recordBody(review.version(due), "1.00", at, pad)), 400,
                "INVALID_REQUEST");
        assertError(collections.voidCollection(moderator, collected, voidBody(review.version(collected), pad)), 400,
                "INVALID_REQUEST");
        for (String path : List.of(collectionPath(due), voidPath(collected))) {
            assertError(collections.raw(moderator, path, "text/plain", "{\"version\":1}"), 415, "INVALID_REQUEST");
            assertThat(raw(path + "/").statusCode()).as(path + "/").isEqualTo(403);
            int slash = path.lastIndexOf('/');
            String base = path.substring(0, slash);
            String command = path.substring(slash);
            for (String form : List.of(base + "%2F" + command.substring(1),
                    base + "/../" + base.substring(base.lastIndexOf('/') + 1) + command, path + "%00", path + "%2F")) {
                assertThat(raw(form).statusCode()).as("path form " + form).isEqualTo(400);
            }
        }
        assertThat(List.of(collections.written(due), collections.written(collected))).as("nothing stored")
                .isEqualTo(before);
        collections.recorded(moderator, due, null, null);                                 // positive controls
        assertThat(collections.voidCollection(moderator, collected, review.version(collected), REASON).statusCode())
                .isEqualTo(200);
    }

    // IT-42-05: markup is stored and shown literally to staff only
    @Test
    void markupInANoteAndAReasonIsStoredAndShownLiterally() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = collections.deliveredOrder(PLAIN, null, moderator, d1);
        BigDecimal payable = collections.payable(order.id());
        collections.recorded(moderator, order.id(), payable.add(BigDecimal.ONE), MARKUP);
        assertThat(collections.voidCollection(admin, order.id(), review.version(order.id()), MARKUP).statusCode())
                .isEqualTo(200);
        assertThat(collections.collectionRows(order.id())).singleElement().satisfies(row -> {
            assertThat(row.note()).isEqualTo(MARKUP);
            assertThat(row.voidReason()).isEqualTo(MARKUP);
        });
        assertThat(entries(collections.detail(moderator, order.id()))).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("note", MARKUP).containsEntry("voidReason", MARKUP));
        assertOmits(review.customerView(order), List.of(MARKUP, "onerror"));
    }

    // IT-42-05: logs
    @Test
    void logsHoldNoAmountNoteReasonRecipientContentsTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var order = collections.deliveredOrder(PLAIN, customer.actor(), moderator, d1);
        var staff = review.detail(moderator, order.id());
        String note = "Synthetic log probe note 4471";
        String reason = "Synthetic log probe reason 5582";
        BigDecimal sent = collections.payable(order.id()).add(new BigDecimal("4271.35"));
        var secrets = new ArrayList<String>(List.of(order.tracking(), customer.mobile(), customer.email(), note, reason,
                text(sent), d1.session().token(), moderator.token(), admin.token()));
        object(staff.get("delivery")).values().forEach(value -> secrets.add((String) value));
        DiscountTestApi.items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));
        long version = review.version(order.id());
        var at = collections.deliveredMinute(order.id());

        assertError(collections.recordCollection(d1.session(), order.id(), version, sent, at, note), 403, "ACCESS_DENIED");
        assertError(collections.recordCollection(moderator, order.id(), version, sent, at, null), 400, "INVALID_REQUEST");
        assertError(collections.recordCollection(moderator, order.id(), version, sent, at, note + "\u0007"), 400,
                "INVALID_REQUEST");
        assertError(collections.recordCollection(moderator, order.id(), version - 1, sent, at, note), 409,
                "STALE_UPDATE");
        assertThat(collections.recordCollection(moderator, order.id(), version, sent, at, note).statusCode())
                .isEqualTo(200);
        assertError(collections.voidCollection(moderator, order.id(), version, reason), 409, "STALE_UPDATE");
        assertThat(collections.voidCollection(admin, order.id(), review.version(order.id()), reason).statusCode())
                .isEqualTo(200);
        review.detail(moderator, order.id());
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    /** Both routes for {@code actor} answer {@code status} and {@code code}. */
    private void assertBothRoutes(CatalogTestApi.Actor actor, String due, String collected, int status, String code)
            throws Exception {
        assertError(collections.recordCollection(actor, due, review.version(due), collections.payable(due),
                Instant.now(), null), status, code);
        assertError(collections.voidCollection(actor, collected, review.version(collected), REASON), status, code);
    }

    private static Map<String, Object> without(Map<String, Object> body, String key) {
        var copy = new LinkedHashMap<>(body);
        copy.remove(key);
        return copy;
    }

    /** A request sent byte for byte: the path is not normalized. */
    private HttpResponse<String> raw(String path) throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).POST(
                    HttpRequest.BodyPublishers.ofByteArray("{\"version\":1}".getBytes(StandardCharsets.UTF_8)));
            request.header("Authorization", "Bearer " + moderator.token());
            request.header("Content-Type", JSON);
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }
}
