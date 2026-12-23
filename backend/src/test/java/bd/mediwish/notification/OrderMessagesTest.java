package bd.mediwish.notification;

import org.junit.jupiter.api.Test;
import org.springframework.context.NoSuchMessageException;
import org.springframework.context.support.ResourceBundleMessageSource;

import java.lang.reflect.RecordComponent;
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Ticket 26 U-N8 to U-N11, Ticket 34 U-B4, Ticket 37 U-B5, Ticket 40, Ticket 41 U-B8, Ticket 38 U-B6 and Ticket 35
 * U-B8: English message text from the production bundle, with no password path.
 */
class OrderMessagesTest {
    private static final String TRACKING = "MW-7K2D-9QXA";
    /** ASCII characters outside the GSM 03.38 basic set (absent or escape-table only, which costs two septets). */
    private static final String NOT_GSM_BASIC = "`[]{}\\^~|";

    private final OrderMessages messages = new OrderMessages(bundle());

    private record Text(NotificationEventType type, String sms, String subject, String body) {
        /** A type whose SMS and email body are the same words. */
        static Text same(NotificationEventType type, String text, String subject) {
            return new Text(type, text, subject, text);
        }
    }

    // U-N8, U-N9, U-N10; Ticket 34 U-B4, Ticket 35 U-B8, Ticket 38 U-B6, Ticket 39 U-B9, Ticket 41 U-B8 (OD1, D24).
    // Every row is rendered with the same facts, so only the exact text passes: a leaked reason, amount, mobile, email or
    // password fails its row.
    @Test
    void everyEventTypeHasItsExactEnglishTextsAndNothingPrivate() {
        var texts = List.of(
                new Text(NotificationEventType.ORDER_PLACED,
                        "Medi Wish: your order MW-7K2D-9QXA is placed. Total Tk 1250.50, cash on delivery. "
                                + "Keep your Tracking Number to follow your order.",
                        "Your Medi Wish order MW-7K2D-9QXA",
                        "Thank you for your order with Medi Wish.\n\nTracking Number: MW-7K2D-9QXA\nTotal: Tk 1250.50\n"
                                + "Payment: cash on delivery\n\nKeep your Tracking Number to follow your order."),
                // Email only.
                new Text(NotificationEventType.ORDER_CONFIRMED, null,
                        "Your Medi Wish order MW-7K2D-9QXA is confirmed",
                        "Medi Wish: your order MW-7K2D-9QXA is confirmed and is being prepared for delivery."),
                Text.same(NotificationEventType.ORDER_REJECTED,
                        "Medi Wish: your order MW-7K2D-9QXA was not approved and has been cancelled. "
                                + "Reason: Out of stock",
                        "Your Medi Wish order MW-7K2D-9QXA was not approved"),
                new Text(NotificationEventType.ORDER_OUT_FOR_DELIVERY,
                        "Medi Wish: your order MW-7K2D-9QXA is out for delivery. Please keep Tk 1250.50 ready in cash.",
                        "Your Medi Wish order MW-7K2D-9QXA is out for delivery",
                        "Medi Wish: your order MW-7K2D-9QXA is out for delivery.\n\nTracking Number: MW-7K2D-9QXA\n"
                                + "Cash to pay on delivery: Tk 1250.50"),
                Text.same(NotificationEventType.ORDER_DELIVERED,
                        "Medi Wish: your order MW-7K2D-9QXA has been delivered. Thank you for shopping with us.",
                        "Your Medi Wish order MW-7K2D-9QXA has been delivered"),
                Text.same(NotificationEventType.ORDER_DELIVERY_FAILED,
                        "Medi Wish: we could not deliver your order MW-7K2D-9QXA. Our team will contact you about the "
                                + "next step.",
                        "We could not deliver your Medi Wish order MW-7K2D-9QXA"),
                Text.same(NotificationEventType.ORDER_RETURNED,
                        "Medi Wish: your order MW-7K2D-9QXA was not delivered and has come back to our store.",
                        "Your Medi Wish order MW-7K2D-9QXA was not delivered"),
                Text.same(NotificationEventType.ORDER_CANCELLED,
                        "Medi Wish: your order MW-7K2D-9QXA has been cancelled.",
                        "Your Medi Wish order MW-7K2D-9QXA has been cancelled"),
                new Text(NotificationEventType.ORDER_REVISED,
                        "Medi Wish: your order MW-7K2D-9QXA has been changed as agreed with you.",
                        "Your Medi Wish order MW-7K2D-9QXA has been changed",
                        "Medi Wish: your order MW-7K2D-9QXA has been changed as agreed with you. Sign in or track your "
                                + "order to see the new total."),
                Text.same(NotificationEventType.REFUND_REQUESTED,
                        "Medi Wish: we received your refund request for order MW-7K2D-9QXA. We will tell you our "
                                + "decision.",
                        "Refund request received for Medi Wish order MW-7K2D-9QXA"),
                Text.same(NotificationEventType.REFUND_APPROVED,
                        "Medi Wish: a refund of Tk 1040.00 for order MW-7K2D-9QXA is approved. The money has not been "
                                + "sent yet.",
                        "Refund approved for Medi Wish order MW-7K2D-9QXA"),
                Text.same(NotificationEventType.REFUND_REJECTED,
                        "Medi Wish: a refund for order MW-7K2D-9QXA was not approved. Reason: Out of stock",
                        "Refund not approved for Medi Wish order MW-7K2D-9QXA"),
                Text.same(NotificationEventType.REFUND_COMPLETED,
                        "Medi Wish: Tk 1040.00 for order MW-7K2D-9QXA has been refunded to you.",
                        "Refund sent for Medi Wish order MW-7K2D-9QXA"));
        assertThat(texts).extracting(Text::type).containsExactly(NotificationEventType.values());

        var facts = facts("COD", "1250.5", "Out of stock", "1040");
        for (var text : texts) {
            var type = text.type();
            if (text.sms() == null) {
                assertThatThrownBy(() -> messages.sms(type, facts)).as("%s SMS", type)
                        .isInstanceOf(NoSuchMessageException.class);
            } else {
                String sms = messages.sms(type, facts);
                assertThat(sms).as("%s SMS", type).isEqualTo(text.sms()).hasSizeLessThanOrEqualTo(160);
                assertGsm7(sms);
            }
            assertThat(messages.emailSubject(type, facts)).as("%s subject", type).isEqualTo(text.subject());
            assertThat(messages.emailBody(type, facts)).as("%s body", type).isEqualTo(text.body());
        }
    }

    // U-B5 (Ticket 37) and Ticket 35 U-B8: the staff reason is shown verbatim in the texts and never in the subject.
    @Test
    void aReasonIsShownAsWrittenInTheTextsAndNeverInTheSubject() {
        String[][] rejections = {
                {"ORDER_REJECTED", "Medi Wish: your order MW-7K2D-9QXA was not approved and has been cancelled. Reason: ",
                        "Your Medi Wish order MW-7K2D-9QXA was not approved"},
                {"REFUND_REJECTED", "Medi Wish: a refund for order MW-7K2D-9QXA was not approved. Reason: ",
                        "Refund not approved for Medi Wish order MW-7K2D-9QXA"}};
        String braces = "Synthetic: we couldn't check {0} and '{1}'\nPlease contact us";
        String bangla = "\u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE";
        for (String[] rejection : rejections) {
            var type = NotificationEventType.valueOf(rejection[0]);
            for (String reason : new String[] {braces, bangla}) {
                var facts = facts("COD", "10.00", reason, null);
                String row = type + " " + reason;
                assertThat(messages.sms(type, facts)).as(row).isEqualTo(rejection[1] + reason);
                assertThat(messages.emailBody(type, facts)).as(row).isEqualTo(rejection[1] + reason);
                assertThat(messages.emailSubject(type, facts)).as(row).isEqualTo(rejection[2]);
            }
        }
    }

    // U-B5: a fact the text cannot use or does not have is the worker's LOCAL_FAILURE, never a wrong message.
    @Test
    void anUnexpectedFactThrowsForTheWorkerToRecordAsLocalFailure() {
        var card = facts("CARD", "10.00", "x", "1040");
        var cash = facts("COD", "10.00", "x", "1040");
        for (var type : NotificationEventType.values()) {
            // Both texts speak of cash on delivery; the others have no payment wording, so any method renders.
            if (type == NotificationEventType.ORDER_PLACED || type == NotificationEventType.ORDER_OUT_FOR_DELIVERY) {
                refused(type + " by card", type, card);
                continue;
            }
            assertThat(messages.emailBody(type, card)).as(type + " by card")
                    .isEqualTo(messages.emailBody(type, cash));
            if (type != NotificationEventType.ORDER_CONFIRMED) {
                assertThat(messages.sms(type, card)).as(type + " by card").isEqualTo(messages.sms(type, cash));
            }
        }
        for (var type : List.of(NotificationEventType.ORDER_REJECTED, NotificationEventType.REFUND_REJECTED)) {
            refused(type + " without a reason", type, facts("COD", "10.00", null, null));
        }
        for (var type : List.of(NotificationEventType.REFUND_APPROVED, NotificationEventType.REFUND_COMPLETED)) {
            refused(type + " without a refund amount", type, facts("COD", "10", null, null));
        }
    }

    private void refused(String row, NotificationEventType type, OrderMessage facts) {
        assertThat(catchThrowable(() -> messages.sms(type, facts))).as(row).isInstanceOf(IllegalStateException.class);
        assertThat(catchThrowable(() -> messages.emailBody(type, facts))).as(row)
                .isInstanceOf(IllegalStateException.class);
    }

    // U-N8, Ticket 35 U-B8, Ticket 36 U-B8 (D14): the scale-2 plain string, never grouped, trimmed or rounded.
    @Test
    void amountsArePlainWithTwoDecimalsAndNeverRounded() {
        String[][] amounts = {{"100", "100.00"}, {"1040", "1040.00"}, {"99999999999.99", "99999999999.99"}};
        for (var type : List.of(NotificationEventType.ORDER_PLACED, NotificationEventType.ORDER_OUT_FOR_DELIVERY,
                NotificationEventType.REFUND_APPROVED, NotificationEventType.REFUND_COMPLETED)) {
            for (String[] amount : amounts) {
                var facts = facts("COD", amount[0], null, amount[0]);
                String row = type + " " + amount[0];
                String shown = "Tk " + Pattern.quote(amount[1]) + "(?!\\d)";
                String sms = messages.sms(type, facts);
                assertThat(sms).as(row).containsPattern(shown).hasSizeLessThanOrEqualTo(160);
                assertGsm7(sms);
                assertThat(messages.emailBody(type, facts)).as(row).containsPattern(shown);
            }
            var fraction = facts("COD", "1.005", null, "1.005");
            assertThat(catchThrowable(() -> messages.sms(type, fraction))).as(type + " 1.005")
                    .isInstanceOf(ArithmeticException.class);
            assertThat(catchThrowable(() -> messages.emailBody(type, fraction))).as(type + " 1.005")
                    .isInstanceOf(ArithmeticException.class);
        }
    }

    // U-N11
    @Test
    void theMessageFactsHaveExactlySevenComponentsAndNoPassword() {
        // Ticket 37 added the rejection reason, Ticket 35 the refund amount; the text form still prints nothing.
        assertThat(Arrays.stream(OrderMessage.class.getRecordComponents()).map(RecordComponent::getName))
                .containsExactly("trackingNumber", "total", "paymentMethod", "mobile", "email", "rejectionReason",
                        "refundAmount");
        assertThat(order("1", "buyer@example.test").toString()).isEqualTo("OrderMessage[]");
        assertThat(rejected("secret-reason", null).toString()).isEqualTo("OrderMessage[]");
        assertThat(approved("1040.00").toString()).isEqualTo("OrderMessage[]");
    }

    private static OrderMessage order(String total, String email) {
        return new OrderMessage(TRACKING, new BigDecimal(total), "COD", "01700000000", email, null, null);
    }

    private static OrderMessage rejected(String reason, String email) {
        return new OrderMessage(TRACKING, new BigDecimal("10.00"), "COD", "01700000000", email, reason, null);
    }

    private static OrderMessage facts(String paymentMethod, String total, String reason, String refundAmount) {
        return new OrderMessage(TRACKING, new BigDecimal(total), paymentMethod, "01700000000", "buyer@example.test",
                reason, refundAmount == null ? null : new BigDecimal(refundAmount));
    }

    private static OrderMessage approved(String amount) {
        return new OrderMessage(TRACKING, new BigDecimal("10.00"), "COD", "01700000000", null, null,
                new BigDecimal(amount));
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

    // ---- Ticket 65 U-B5: the order messages stay English, whatever the server's default language ----

    private static ResourceBundleMessageSource sourceWithSystemFallback(boolean fallbackToSystemLocale) {
        var source = new ResourceBundleMessageSource();
        source.setBasename("messages");
        source.setDefaultEncoding("UTF-8");
        source.setFallbackToSystemLocale(fallbackToSystemLocale);
        return source;
    }

    /** Every template of every event, SMS and email, rendered with one set of facts that fills every placeholder. */
    private static Map<String, String> renderEverything(OrderMessages rendering) {
        var facts = new OrderMessage(TRACKING, new BigDecimal("1250.5"), "COD", "01700000000", "buyer@example.test",
                "Out of stock", new BigDecimal("316.5"));
        var rendered = new LinkedHashMap<String, String>();
        for (NotificationEventType type : NotificationEventType.values()) {
            rendered.put(type + ".sms", attempt(() -> rendering.sms(type, facts)));
            rendered.put(type + ".email.subject", attempt(() -> rendering.emailSubject(type, facts)));
            rendered.put(type + ".email.body", attempt(() -> rendering.emailBody(type, facts)));
        }
        return rendered;
    }

    private static String attempt(java.util.function.Supplier<String> render) {
        try {
            return render.get();
        } catch (NoSuchMessageException absent) {
            return "<no such template>";
        }
    }

    @Test
    void everyTemplateRendersTheSameEnglishWhateverTheServersDefaultLanguage() {
        Locale saved = Locale.getDefault();
        try {
            for (boolean fallback : new boolean[] {false, true}) {
                Locale.setDefault(Locale.US);
                var underEnglish = renderEverything(new OrderMessages(sourceWithSystemFallback(fallback)));
                Locale.setDefault(Locale.forLanguageTag("bn-BD"));
                var underBangla = renderEverything(new OrderMessages(sourceWithSystemFallback(fallback)));

                assertThat(underBangla).as("fallback to system locale " + fallback).isEqualTo(underEnglish);
                assertThat(underBangla.values()).as("templates").hasSizeGreaterThan(30);
                assertThat(underBangla.values().stream().filter(text -> !text.equals("<no such template>")).count())
                        .isGreaterThan(30);
                underBangla.forEach((template, text) -> assertThat(text.codePoints()
                        .noneMatch(c -> Character.UnicodeScript.of(c) == Character.UnicodeScript.BENGALI))
                        .as(template + " holds no Bengali text").isTrue());
            }
        } finally {
            Locale.setDefault(saved);
        }
    }
}
