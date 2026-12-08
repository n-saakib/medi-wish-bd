package bd.mediwish.catalog;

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
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.CheckoutApi.ACCOUNT_PAYMENT_ATTEMPTS;
import static bd.mediwish.catalog.CheckoutApi.GUEST_PAYMENT_ATTEMPTS;
import static bd.mediwish.catalog.CheckoutApi.accessCookie;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.NotificationTestApi.secretForms;
import static bd.mediwish.catalog.PaymentTestApi.REMOVE;
import static bd.mediwish.catalog.PaymentTestApi.attempt;
import static bd.mediwish.catalog.PaymentTestApi.verifying;
import static bd.mediwish.catalog.PaymentTestApi.with;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 27 IT-27-06 (C16, C22): the two initiation routes' guards (CSRF and binding on the guest route, checked before
 * the body shape; Bearer on the CSRF-exempt account route), input abuse refusals that echo nothing, unknown methods
 * and paths as bounded refusals with no call and no row, and secret hygiene in logs, tables and answers. The
 * denied-Order {@code 404} matrix is IT-27-05e's.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PaymentStartSecurityIT {
    private ControlledSslCommerz stub;
    private PaymentTestApi payments;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        stub = ControlledSslCommerz.start(PaymentTestApi.PROVIDER_TIMEOUT.multipliedBy(3));
        payments = PaymentTestApi.start(stub);
        checkout = payments.checkout();
        notifications = new NotificationTestApi(checkout);
        product = checkout.product("31.00");
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (payments != null) payments.close();
        } finally {
            if (stub != null) stub.close();
        }
    }

    @BeforeEach
    void resetStub() { stub.reset(); }

    private PaymentTestApi.Order guestOrder() throws Exception {
        return payments.guestOrder("ONLINE", List.of(line(product, 1)));
    }

    // IT-27-06 guest route guards
    @Test
    @DisplayName("IT-27-06 the guest route needs CSRF and exactly one valid binding, checked before the body shape")
    void theGuestRouteNeedsCsrfAndOneValidBindingBeforeTheBody() throws Exception {
        var order = guestOrder();
        String body = encode(attempt(order, UUID.randomUUID()));
        String binding = order.guest().binding();
        String csrf = order.guest().csrf();
        String other = checkout.guest().binding();
        String access = accessCookie(checkout.lookupGuest(order.tracking(), order.password()));
        assertThat(access).as("a valid MW_GUEST_ORDER cookie").isNotBlank();

        assertError(guest(Map.of("Cookie", "MW_GUEST_CHECKOUT=" + binding), body), 403, "ACCESS_DENIED");
        var refusals = List.of(
                csrf(csrf, null),
                csrf(csrf, "MW_GUEST_CHECKOUT=short!"),
                csrf(csrf, "MW_GUEST_CHECKOUT=" + binding + "; MW_GUEST_CHECKOUT=" + other),
                csrf(csrf, "MW_GUEST_ORDER=" + access));
        for (var headers : refusals) {
            var refused = guest(headers, body);
            assertError(refused, 403, "ACCESS_DENIED");
            assertOmits(refused, List.of(binding, other, access, order.tracking()));
        }
        assertError(guest(csrf(csrf, null), "{\"trackingNumber\":"), 403, "ACCESS_DENIED");
        assertThat(payments.attempts(order.tracking())).isEmpty();
        assertThat(stub.calls()).isEmpty();
    }

    // IT-27-06 account route guards
    @Test
    @DisplayName("IT-27-06 the account route needs a current Bearer, is CSRF-exempt, and serves a Moderator's own Order")
    void theAccountRouteNeedsACurrentBearerAndIsCsrfExempt() throws Exception {
        var customer = payments.api().actor("CUSTOMER");
        var order = payments.accountOrder(customer, "ONLINE", List.of(line(product, 1)));
        var body = attempt(order, UUID.randomUUID());

        assertError(payments.api().send("POST", ACCOUNT_PAYMENT_ATTEMPTS, (CatalogTestApi.Actor) null, body), 401,
                "AUTHENTICATION_REQUIRED");
        var signedOut = payments.api().actor("CUSTOMER");
        assertThat(payments.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.userId())).isOne();
        assertError(checkout.initiateAccount(signedOut, body), 401, "AUTHENTICATION_REQUIRED");
        assertThat(stub.calls()).isEmpty();

        // initiateAccount sends the Bearer and no CSRF token: the route is exempt.
        payments.opened(checkout.initiateAccount(customer, body), 201, order.total());

        var moderator = payments.api().actor("MODERATOR");
        var own = payments.accountOrder(moderator, "ONLINE", List.of(line(product, 1)));
        payments.opened(payments.initiate(own, attempt(own, UUID.randomUUID())), 201, own.total());
        var customers = payments.accountOrder(payments.api().actor("CUSTOMER"), "ONLINE", List.of(line(product, 1)));
        assertError(checkout.initiateAccount(moderator, attempt(customers, UUID.randomUUID())), 404, "NOT_FOUND");
        assertThat(payments.attempts(customers.tracking())).isEmpty();
    }

    // IT-27-06 input abuse
    @Test
    @DisplayName("IT-27-06 malformed, oversized and wrongly typed bodies are bounded refusals that echo nothing")
    void badBodiesAreBoundedRefusalsThatEchoNothing() throws Exception {
        var order = guestOrder();
        var customer = payments.api().actor("CUSTOMER");
        var account = payments.accountOrder(customer, "ONLINE", List.of(line(product, 1)));
        String m = "echo" + PublicCatalogIT.token();
        for (var target : List.of(order, account)) {
            var valid = attempt(target, UUID.randomUUID());
            var nullKey = with(valid, "attemptKey", null);
            var bad = List.<Object>of("{", "[]", "null", "\"" + m + "\"", Map.of(),
                    with(valid, "attemptKey", REMOVE), with(valid, "trackingNumber", REMOVE),
                    with(valid, "expectedAmount", REMOVE), with(valid, m, 1), nullKey,
                    with(valid, "attemptKey", 123), with(valid, "expectedAmount", 31.00),
                    with(valid, "trackingNumber", List.of(target.tracking())),
                    with(valid, "attemptKey", m), with(valid, "attemptKey", "not-a-uuid-" + m),
                    with(valid, "expectedAmount", "31"), with(valid, "expectedAmount", "31.0"),
                    with(valid, "expectedAmount", "-31.00"),
                    with(valid, "expectedAmount", "123456789012.00"), with(valid, "expectedAmount", m),
                    with(valid, "trackingNumber", "MW-ABCD-EFGI"), with(valid, "trackingNumber", "MW-" + m),
                    with(valid, "trackingNumber", target.tracking() + m));
            for (Object body : bad) {
                var refused = payments.initiate(target, body);
                assertError(refused, 400, "INVALID_REQUEST");
                assertOmits(refused, List.of(m, target.tracking()));
            }
            String oversized = encode(valid).replaceFirst("}$", " ".repeat(17 * 1024) + "}");
            assertError(payments.initiate(target, oversized), 400, "INVALID_REQUEST");
            assertError(send(target, "text/plain", encode(valid)), 415, "INVALID_REQUEST");
            assertThat(payments.attempts(target.tracking())).isEmpty();
        }
        assertThat(stub.calls()).isEmpty();
    }

    // IT-27-06 methods and paths
    @Test
    @DisplayName("IT-27-06 other methods and the unbuilt payment paths are bounded refusals with no call and no row")
    void otherMethodsAndUnbuiltPathsAreBoundedRefusals() throws Exception {
        var order = guestOrder();
        var customer = payments.api().actor("CUSTOMER");
        String body = encode(attempt(order, UUID.randomUUID()));
        long rows = payments.database().single("SELECT count(*) FROM payment_attempts", Long.class);

        var probes = new ArrayList<String[]>();
        for (String route : List.of(GUEST_PAYMENT_ATTEMPTS, ACCOUNT_PAYMENT_ATTEMPTS)) {
            for (String method : List.of("GET", "PUT", "DELETE")) probes.add(new String[] {method, route});
        }
        for (String path : List.of("/api/payments/sslcommerz/return", "/api/payments/sslcommerz/ipn", "/api/payments/x",
                "/api/checkout/guest-orders/x")) {
            for (String method : List.of("GET", "POST", "PUT", "DELETE", "PATCH")) probes.add(new String[] {method, path});
        }
        for (String[] probe : probes) {
            var headers = CheckoutApi.csrfHeaders(order.guest().csrf(), order.guest().binding());
            headers.put("Authorization", "Bearer " + customer.token());
            boolean withBody = !"GET".equals(probe[0]);
            if (withBody) headers.put("Content-Type", "application/json");
            var answer = payments.application().send(probe[0], probe[1], headers, withBody ? body : null);
            System.out.println("IT-27-06 " + probe[0] + " " + probe[1] + " -> " + answer.statusCode());
            assertThat(answer.statusCode()).as(probe[0] + " " + probe[1]).isIn(401, 403, 404, 405);
            assertThat(answer.body()).as("bounded").hasSizeLessThan(512);
            assertThat(json(answer)).as("envelope").containsKeys("code", "message", "requestId");
            assertOmits(answer, List.of(order.tracking(), order.guest().binding()));
        }
        assertThat(stub.calls()).isEmpty();
        assertThat(payments.database().single("SELECT count(*) FROM payment_attempts", Long.class)).isEqualTo(rows);
    }

    // IT-27-06 logs, tables and answers
    @Test
    @DisplayName("IT-27-06 logs, tables and answers hold no store value, session key, reference, binding or customer field")
    void noSecretReachesLogsTablesOrAnswers(CapturedOutput output) throws Exception {
        var opened = guestOrder();                                                       // success
        var openedAnswer = payments.initiate(opened, attempt(opened, UUID.randomUUID()));
        payments.opened(openedAnswer, 201, opened.total());

        var failed = guestOrder();                                                       // FAILED
        stub.script(ControlledSslCommerz.FAILED);
        var failedAnswer = payments.initiate(failed, attempt(failed, UUID.randomUUID()));
        assertError(failedAnswer, 503, "PAYMENT_UNAVAILABLE");

        var unknown = guestOrder();                                                      // UNKNOWN
        stub.script(ControlledSslCommerz.ERROR_5XX);
        var unknownAnswer = payments.initiate(unknown, attempt(unknown, UUID.randomUUID()));
        verifying(unknownAnswer, 201, unknown.total());

        var missingAnswer = checkout.initiateGuest(opened.guest(),                       // 404
                CheckoutApi.attemptBody(NotificationTestApi.trackingNumber(), UUID.randomUUID(), opened.total()));
        assertError(missingAnswer, 404, "NOT_FOUND");

        var orders = List.of(opened, failed, unknown);
        var calls = new ArrayList<ControlledSslCommerz.Call>();
        for (var order : orders) calls.addAll(payments.calls(order));
        assertThat(calls).hasSize(3);
        String sessionKey = payments.calls(opened).getFirst().sessionKey();

        var secrets = new ArrayList<String>(List.of(stub.storeId(), stub.storePassword(), sessionKey,
                stub.gatewayUrl(sessionKey)));
        for (var order : orders) {
            var address = object(order.body().get("address"));
            secrets.add(order.tracking());
            secrets.add((String) address.get("mobile"));
            secrets.add((String) address.get("recipientName"));
            secrets.add(order.guest().binding());
            secrets.addAll(secretForms(order.password()));
        }
        for (var call : calls) secrets.add(call.tranId());

        // Positive control: request logging reached the captured output, so the omission check is meaningful.
        assertThat(output.getAll()).contains("HTTP response status=");
        assertOmits("captured output", output.getAll(), secrets);
        // One INFO line per initiation with its outcome class (4.5, 6.3), tied to the answer's request id.
        assertOutcomeLine(output, openedAnswer, "OPENED");
        assertOutcomeLine(output, failedAnswer, "REFUSED");
        assertOutcomeLine(output, unknownAnswer, "UNKNOWN");
        assertOutcomeLine(output, missingAnswer, null);

        var stored = new ArrayList<String>(secretForms(opened.password()));
        stored.add(opened.guest().binding());
        stored.add(stub.storePassword());
        assertThat(notifications.tablesContaining(stored)).isEmpty();
        assertThat(notifications.tablesContaining(List.of(sessionKey))).containsExactly("payment_attempts");
        assertThat(notifications.tablesContaining(List.of(opened.tracking()))).as("positive control").contains("orders");

        var answers = Map.of(opened, openedAnswer, failed, failedAnswer, unknown, unknownAnswer);
        for (var entry : answers.entrySet()) {
            var order = entry.getKey();
            var address = object(order.body().get("address"));
            var hidden = new ArrayList<String>(List.of(stub.storeId(), stub.storePassword(), order.guest().binding(),
                    order.body().get("placementId").toString(), (String) address.get("mobile"),
                    (String) address.get("recipientName"), (String) address.get("addressLine"),
                    payments.orderId(order.tracking()).toString()));
            hidden.addAll(payments.database().query("SELECT a.merchant_reference FROM payment_attempts a JOIN orders o "
                    + "ON o.id = a.order_id WHERE o.tracking_number = ?", row -> row.getString(1), order.tracking()));
            hidden.addAll(payments.database().query("SELECT a.id::text FROM payment_attempts a JOIN orders o "
                    + "ON o.id = a.order_id WHERE o.tracking_number = ?", row -> row.getString(1), order.tracking()));
            // The OPEN answer carries the gateway URL, which embeds the session key by design (A6).
            if (order != opened) hidden.add(sessionKey);
            assertOmits(entry.getValue(), hidden);
            if (order == opened) assertOmits("OPEN answer outside gatewayUrl",
                    entry.getValue().body().replace(stub.gatewayUrl(sessionKey), ""), List.of(sessionKey));
        }
        assertOmits(missingAnswer, secrets);
    }

    /**
     * The answer's request lines hold exactly one line with {@code outcome} (none when null) and no other outcome
     * class.
     */
    private static void assertOutcomeLine(CapturedOutput output, HttpResponse<String> answer, String outcome) {
        String requestId = answer.headers().firstValue("X-Request-ID").orElseThrow();
        var lines = output.getAll().lines().filter(line -> line.contains(requestId)).toList();
        assertThat(lines).as("request lines").isNotEmpty();
        for (String outcomeClass : List.of("OPENED", "REFUSED", "UNKNOWN", "RECORD_FAILED")) {
            var pattern = Pattern.compile("\\b" + outcomeClass + "\\b");
            long count = lines.stream().filter(line -> pattern.matcher(line).find()).count();
            assertThat(count).as("lines with outcome class %s", outcomeClass)
                    .isEqualTo(outcomeClass.equals(outcome) ? 1 : 0);
        }
    }

    private HttpResponse<String> guest(Map<String, String> headers, String body) throws Exception {
        var all = new HashMap<>(headers);
        all.put("Content-Type", "application/json");
        return payments.application().send("POST", GUEST_PAYMENT_ATTEMPTS, all, body);
    }

    /** A CSRF pair plus {@code extraCookies} (none when null). */
    private static Map<String, String> csrf(String csrf, String extraCookies) {
        var headers = new HashMap<String, String>();
        headers.put("Cookie", "XSRF-TOKEN=" + csrf + (extraCookies == null ? "" : "; " + extraCookies));
        headers.put("X-XSRF-TOKEN", csrf);
        return headers;
    }

    /** Sends {@code body} on the Order's own route and scope with {@code contentType}. */
    private HttpResponse<String> send(PaymentTestApi.Order order, String contentType, String body) throws Exception {
        if (order.isGuest()) {
            var headers = CheckoutApi.csrfHeaders(order.guest().csrf(), order.guest().binding());
            headers.put("Content-Type", contentType);
            return payments.application().send("POST", GUEST_PAYMENT_ATTEMPTS, headers, body);
        }
        return payments.application().send("POST", ACCOUNT_PAYMENT_ATTEMPTS, Map.of("Authorization",
                "Bearer " + order.customer().token(), "Content-Type", contentType), body);
    }
}
