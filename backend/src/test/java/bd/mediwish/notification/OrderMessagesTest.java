package bd.mediwish.notification;

import org.junit.jupiter.api.Test;
import org.springframework.context.NoSuchMessageException;
import org.springframework.context.support.ResourceBundleMessageSource;
import org.springframework.context.support.StaticMessageSource;

import java.lang.reflect.RecordComponent;
import java.math.BigDecimal;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 26 U-N8 to U-N11 and Ticket 34 U-B4: English message text from the production bundle, with no password path.
 */
class OrderMessagesTest {
    private static final String TRACKING = "MW-7K2D-9QXA";
    /** ASCII characters outside the GSM 03.38 basic set (absent or escape-table only, which costs two septets). */
    private static final String NOT_GSM_BASIC = "`[]{}\\^~|";

    private final OrderMessages messages = new OrderMessages(bundle());

    // U-N8
    @Test
    void theSmsIsThePinnedEnglishTextInGsm7() {
        String sms = messages.sms(NotificationEventType.ORDER_PLACED, order("29.25", null));
        assertThat(sms).isEqualTo("Medi Wish: your order MW-7K2D-9QXA is placed. Total Tk 29.25, cash on delivery. "
                + "Keep your Tracking Number to follow your order.");
        assertGsm7(sms);
        String largest = messages.sms(NotificationEventType.ORDER_PLACED, order("99999999999.99", null));
        assertThat(largest).contains("Total Tk 99999999999.99").hasSizeLessThanOrEqualTo(160);
        assertGsm7(largest);
        assertThat(messages.sms(NotificationEventType.ORDER_PLACED, order("100", null))).contains("Total Tk 100.00");
    }

    // U-N9
    @Test
    void theEmailCarriesTheSameFacts() {
        var order = order("1250.5", "buyer@example.test");
        String subject = messages.emailSubject(NotificationEventType.ORDER_PLACED, order);
        String body = messages.emailBody(NotificationEventType.ORDER_PLACED, order);
        assertThat(subject).isEqualTo("Your Medi Wish order " + TRACKING);
        assertThat(body).contains("Tracking Number: " + TRACKING, "Total: Tk 1250.50", "cash on delivery")
                .doesNotContain("buyer@example.test", "01700000000");
        for (String text : new String[] {subject, body}) {
            assertThat(text).doesNotContainPattern("\\{\\d+}").doesNotContainIgnoringCase("password");
            assertThat(text.chars()).allMatch(c -> c == '\n' || (c >= 0x20 && c < 0x7f));
        }
    }

    // Ticket 27 U-B10: an ONLINE Order has its own wording with the same facts; COD keeps its text.
    @Test
    void anOnlineOrderSaysItIsToBePaidOnline() {
        var online = new OrderMessage(TRACKING, new BigDecimal("29.25"), "ONLINE", "01700000000", "buyer@example.test");
        String sms = messages.sms(NotificationEventType.ORDER_PLACED, online);
        assertThat(sms).isEqualTo("Medi Wish: your order MW-7K2D-9QXA is placed. Total Tk 29.25, to be paid online. "
                + "Keep your Tracking Number to follow your order.");
        assertGsm7(sms);
        var largest = new OrderMessage(TRACKING, new BigDecimal("99999999999.99"), "ONLINE", "01700000000", null);
        assertThat(messages.sms(NotificationEventType.ORDER_PLACED, largest)).hasSizeLessThanOrEqualTo(160);
        assertThat(messages.emailSubject(NotificationEventType.ORDER_PLACED, online))
                .isEqualTo("Your Medi Wish order " + TRACKING);
        String body = messages.emailBody(NotificationEventType.ORDER_PLACED, online);
        assertThat(body).contains("Tracking Number: " + TRACKING, "Total: Tk 29.25", "Payment: online")
                .doesNotContain("cash on delivery", "buyer@example.test", "01700000000")
                .doesNotContainIgnoringCase("password");
        assertThat(body.chars()).allMatch(c -> c == '\n' || (c >= 0x20 && c < 0x7f));
        assertThat(messages.emailBody(NotificationEventType.ORDER_PLACED, order("29.25", null)))
                .contains("Payment: cash on delivery");
    }

    // U-B4
    @Test
    void theConfirmationEmailCarriesOnlyTheTrackingNumber() {
        var order = order("1250.5", "buyer@example.test");
        String subject = messages.emailSubject(NotificationEventType.ORDER_CONFIRMED, order);
        String body = messages.emailBody(NotificationEventType.ORDER_CONFIRMED, order);
        assertThat(subject).isEqualTo("Your Medi Wish order " + TRACKING + " is confirmed");
        assertThat(body).isEqualTo("Medi Wish: your order " + TRACKING
                + " is confirmed and is being prepared for delivery.");
        for (String text : new String[] {subject, body}) {
            assertThat(text).doesNotContainPattern("\\{\\d+}").doesNotContainIgnoringCase("password")
                    .doesNotContain("1250.50", "buyer@example.test", "01700000000", "http", "www.");
            assertThat(text.chars()).allMatch(c -> c >= 0x20 && c < 0x7f);
        }
        // No payment wording, so any payment method renders; there is no SMS text for a confirmation.
        var card = new OrderMessage(TRACKING, new BigDecimal("10.00"), "CARD", "01700000000", "buyer@example.test");
        assertThat(messages.emailBody(NotificationEventType.ORDER_CONFIRMED, card)).contains(TRACKING);
        assertThatThrownBy(() -> messages.sms(NotificationEventType.ORDER_CONFIRMED, order))
                .isInstanceOf(NoSuchMessageException.class);
    }

    // U-N10, as changed by Ticket 34 U-B4: the keys of the channels each type can use.
    @Test
    void everyEventTypeHasTheKeysOfItsChannels() {
        var bundle = bundle();
        for (var type : NotificationEventType.values()) {
            String[] parts = switch (type) {
                case ORDER_PLACED -> new String[] {"sms", "email.subject", "email.body"};
                case ORDER_CONFIRMED -> new String[] {"email.subject", "email.body"};
            };
            for (String part : parts) {
                String key = "notification." + type.name() + "." + part;
                assertThat(bundle.getMessage(key, new Object[] {TRACKING, "1.00"}, java.util.Locale.ENGLISH))
                        .as(key).isNotBlank();
            }
        }
        var empty = new OrderMessages(new StaticMessageSource());
        assertThatThrownBy(() -> empty.sms(NotificationEventType.ORDER_PLACED, order("1", null)))
                .isInstanceOf(NoSuchMessageException.class);
    }

    @Test
    void anUnexpectedFactThrowsForTheWorkerToRecordAsLocalFailure() {
        var card = new OrderMessage(TRACKING, new BigDecimal("10.00"), "CARD", "01700000000", null);
        assertThatThrownBy(() -> messages.sms(NotificationEventType.ORDER_PLACED, card))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> messages.sms(NotificationEventType.ORDER_PLACED, order("1.005", null)))
                .isInstanceOf(ArithmeticException.class);
    }

    // U-N11
    @Test
    void theMessageFactsHaveExactlyFiveComponentsAndNoPassword() {
        assertThat(Arrays.stream(OrderMessage.class.getRecordComponents()).map(RecordComponent::getName))
                .containsExactly("trackingNumber", "total", "paymentMethod", "mobile", "email");
        assertThat(order("1", "buyer@example.test").toString()).isEqualTo("OrderMessage[]");
    }

    private static OrderMessage order(String total, String email) {
        return new OrderMessage(TRACKING, new BigDecimal(total), "COD", "01700000000", email);
    }

    private static void assertGsm7(String text) {
        assertThat(text.chars()).allMatch(c -> c >= 0x20 && c < 0x7f && NOT_GSM_BASIC.indexOf(c) < 0);
    }

    private static ResourceBundleMessageSource bundle() {
        var source = new ResourceBundleMessageSource();
        source.setBasename("messages");
        source.setDefaultEncoding("UTF-8");
        source.setFallbackToSystemLocale(false);
        return source;
    }
}
