package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.text.MessageFormat;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;
import java.util.UUID;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.MonitoringTestApi.OPS_A;
import static bd.mediwish.catalog.MonitoringTestApi.alertEmails;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 65 IT-65-02 (AC4): notifications stay English whatever language the request that caused them asked for. The
 * application runs with {@code app.i18n.default-locale=bn}; the Orders are placed, confirmed, made ready and picked up
 * with {@code Accept-Language: bn}, a guest password email is requested with {@code bn}, and an operator alert fires.
 * Every captured SMS and email is byte-equal to the English bundle's rendering and holds no Bengali script. The case
 * passes today for the text (the header is ignored) and must stay green when T4 adds the Bangla bundle: the
 * notification sites must keep reading the root bundle.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-65-02 notifications stay English under Accept-Language bn (@cross-26-65, @cross-32-65, @cross-40-65)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class NotificationLanguageIT {
    private static final ResourceBundle ENGLISH = ResourceBundle.getBundle("messages", Locale.ROOT);
    private static final Pattern BENGALI = Pattern.compile("[\\u0980-\\u09FF]");
    private static final String BANGLA = "bn";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        api.application().restart(Map.of("app.i18n.default-locale", "bn"));
        api.today(TODAY);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        moderator = api.actor("MODERATOR");
        product = checkout.product("12.00");
        checkout.setPasswordEmail(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() throws Exception {
        notifications.drain();
        ControlledNotificationProviders.reset();
    }

    @Test
    @DisplayName("IT-65-02 an account Order placed, confirmed, made ready and picked up with bn sends English notices")
    void accountOrderNoticesAreEnglish() throws Exception {
        var customer = notifications.customer(true);
        var lines = List.of(line(product, 1));
        checkout.fillCart(customer.actor(), lines);
        var body = checkout.body(UUID.randomUUID(), lines);
        var placed = CheckoutApi.placed(post(CheckoutApi.ACCOUNT_ORDERS, customer.actor().token(), body), 201, false);
        String tracking = CheckoutApi.trackingNumber(placed);
        String total = (String) object(object(placed.get("order")).get("summary")).get("total");
        String id = review.orderId(tracking);
        var person = dispatch.deliveryPerson();

        assertThat(post(CheckoutApi.STAFF_ORDERS + "/" + id + "/confirm", moderator.token(),
                Map.of("version", review.version(id))).statusCode()).as("confirm").isEqualTo(200);
        assertThat(post(CheckoutApi.STAFF_ORDERS + "/" + id + "/ready", moderator.token(),
                DispatchTestApi.readyBody(review.version(id), person.id())).statusCode()).as("ready").isEqualTo(200);
        assertThat(post(DispatchTestApi.DELIVERY_ORDERS + "/" + id + "/pickup", person.session().token(),
                DispatchTestApi.pickupBody(review.version(id))).statusCode()).as("pickup").isEqualTo(200);
        deliverNow();

        assertSent(tracking, "ORDER_PLACED", "SMS", "notification.ORDER_PLACED.sms", tracking, total);
        assertSent(tracking, "ORDER_PLACED", "EMAIL", "notification.ORDER_PLACED.email.body", tracking, total);
        assertSent(tracking, "ORDER_CONFIRMED", "EMAIL", "notification.ORDER_CONFIRMED.email.body", tracking);
        assertSent(tracking, "ORDER_OUT_FOR_DELIVERY", "SMS", "notification.ORDER_OUT_FOR_DELIVERY.sms", tracking,
                total);
        assertSent(tracking, "ORDER_OUT_FOR_DELIVERY", "EMAIL", "notification.ORDER_OUT_FOR_DELIVERY.email.body",
                tracking, total);
        assertSubject(tracking, "ORDER_PLACED", "notification.ORDER_PLACED.email.subject", tracking);
        assertSubject(tracking, "ORDER_CONFIRMED", "notification.ORDER_CONFIRMED.email.subject", tracking);
        assertSubject(tracking, "ORDER_OUT_FOR_DELIVERY", "notification.ORDER_OUT_FOR_DELIVERY.email.subject",
                tracking);
        assertNoBengali();
    }

    @Test
    @DisplayName("IT-65-02 a guest Order placed with bn sends the English SMS and the password email is English")
    void guestOrderAndPasswordEmailAreEnglish() throws Exception {
        var guest = checkout.guest();
        var lines = List.of(line(product, 1));
        var body = checkout.body(UUID.randomUUID(), lines);
        String email = GuestPasswordEmailIT.email();
        body.put("email", email);
        var headers = new HashMap<>(CheckoutApi.csrfHeaders(guest.csrf(), guest.binding()));
        headers.put("Content-Type", "application/json");
        headers.put("Accept-Language", BANGLA);
        var answer = CheckoutApi.placed(api.application().send("POST", CheckoutApi.GUEST_ORDERS, headers,
                encode(body)), 201, true);
        String tracking = CheckoutApi.trackingNumber(answer);
        String password = (String) answer.get("guestPassword");
        String total = (String) object(object(answer.get("order")).get("summary")).get("total");

        var sendHeaders = new HashMap<>(CheckoutApi.csrfHeaders(guest.csrf(), guest.binding()));
        sendHeaders.put("Content-Type", "application/json");
        sendHeaders.put("Accept-Language", BANGLA);
        var sent = api.application().send("POST", CheckoutApi.PASSWORD_EMAIL, sendHeaders,
                encode(CheckoutApi.passwordEmail(UUID.randomUUID(), tracking, password)));
        assertThat(sent.statusCode()).as("password email request").isEqualTo(200);
        deliverNow();

        assertSent(tracking, "ORDER_PLACED", "SMS", "notification.ORDER_PLACED.sms", tracking, total);
        var passwordEmails = GuestPasswordEmailIT.emailCalls().stream()
                .filter(call -> call.subject().equals(ENGLISH.getString("guestPasswordEmail.subject"))).toList();
        assertThat(passwordEmails).singleElement().satisfies(call -> {
            assertThat(call.recipient()).isEqualTo(email.toLowerCase(Locale.ROOT));
            assertThat(call.text()).isEqualTo(MessageFormat.format(ENGLISH.getString("guestPasswordEmail.body"),
                    tracking, password));
        });
        assertNoBengali();
    }

    @Test
    @DisplayName("IT-65-02 an operator alert is English when the default language is Bangla")
    void operatorAlertIsEnglish() throws Exception {
        try (var m = MonitoringTestApi.start(Map.of("app.i18n.default-locale", "bn",
                "app.monitoring.alert-recipients", OPS_A))) {
            var order = m.notifications.guestOrder();
            Instant at = m.eventCreatedAt(order.tracking()).plus(m.monitoring().pendingAgeAlert());

            m.check(at);

            var emails = alertEmails();
            assertThat(emails).singleElement().satisfies(email -> {
                assertThat(email.recipient()).isEqualTo(OPS_A);
                assertThat(email.subject()).isEqualTo("Medi Wish testing: "
                        + ENGLISH.getString("monitoring.alert.NOTIFICATIONS_OVERDUE.title") + " FIRING");
                assertThat(email.text().lines()).first().isEqualTo("Alert: NOTIFICATIONS_OVERDUE");
                assertThat(BENGALI.matcher(email.subject() + email.text()).find()).isFalse();
            });
        }
    }

    /**
     * Sends what is due now and keeps the recorder: {@code drain()} ends with {@code reset()}, which would empty the
     * provider calls these cases assert on.
     */
    private void deliverNow() {
        notifications.runOnce(NotificationTestApi.t0());
        notifications.runOnce(NotificationTestApi.t0());
    }

    /** The Order's one delivery of {@code type} on {@code channel}: its captured text equals the English rendering. */
    private void assertSent(String tracking, String type, String channel, String key, Object... args)
            throws Exception {
        var delivery = notifications.delivery(tracking, type, channel);
        assertThat(delivery.state()).as(type + " " + channel).isEqualTo("SENT");
        assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as(type + " " + channel)
                .singleElement().satisfies(call -> assertThat(call.text())
                        .isEqualTo(MessageFormat.format(ENGLISH.getString(key), args)));
    }

    private void assertSubject(String tracking, String type, String key, Object... args) throws Exception {
        var delivery = notifications.delivery(tracking, type, "EMAIL");
        assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).singleElement()
                .satisfies(call -> assertThat(call.subject())
                        .isEqualTo(MessageFormat.format(ENGLISH.getString(key), args)));
    }

    private static void assertNoBengali() {
        assertThat(ControlledNotificationProviders.calls()).isNotEmpty().allSatisfy(call ->
                assertThat(BENGALI.matcher(call.subject() + call.text()).find())
                        .as("Bengali script in %s notification", call.channel()).isFalse());
    }

    /** A POST with the Bearer, JSON and {@code Accept-Language: bn}. */
    private HttpResponse<String> post(String path, String token, Object body) throws Exception {
        var headers = new HashMap<String, String>();
        headers.put("Authorization", "Bearer " + token);
        headers.put("Content-Type", "application/json");
        headers.put("Accept-Language", BANGLA);
        return api.application().send("POST", path, headers, encode(body));
    }
}
