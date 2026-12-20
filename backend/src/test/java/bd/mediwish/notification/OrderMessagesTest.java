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
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;

/**
 * Ticket 26 U-N8 to U-N11, Ticket 34 U-B4, Ticket 37 U-B5, Ticket 40, Ticket 41 U-B8, Ticket 38 U-B6 and Ticket 35
 * U-B8: English message text from the production bundle, with no password path.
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
        var card = new OrderMessage(TRACKING, new BigDecimal("10.00"), "CARD", "01700000000", "buyer@example.test",
                null, null);
        assertThat(messages.emailBody(NotificationEventType.ORDER_CONFIRMED, card)).contains(TRACKING);
        assertThatThrownBy(() -> messages.sms(NotificationEventType.ORDER_CONFIRMED, order))
                .isInstanceOf(NoSuchMessageException.class);
    }

    // U-B5
    @Test
    void theRejectionNoticeCarriesTheTrackingNumberAndTheReasonVerbatim() {
        String reason = "Synthetic: we couldn't check {0} and '{1}'\nPlease contact us";
        var order = rejected(reason, "buyer@example.test");
        String text = "Medi Wish: your order " + TRACKING + " was not approved and has been cancelled. Reason: " + reason;
        assertThat(messages.sms(NotificationEventType.ORDER_REJECTED, order)).isEqualTo(text);
        assertThat(messages.emailBody(NotificationEventType.ORDER_REJECTED, order)).isEqualTo(text);
        assertThat(messages.emailSubject(NotificationEventType.ORDER_REJECTED, order))
                .isEqualTo("Your Medi Wish order " + TRACKING + " was not approved");
        for (String rendered : new String[] {messages.sms(NotificationEventType.ORDER_REJECTED, order),
                messages.emailSubject(NotificationEventType.ORDER_REJECTED, order)}) {
            assertThat(rendered).doesNotContain("10.00", "buyer@example.test", "01700000000")
                    .doesNotContainIgnoringCase("password").doesNotContainIgnoringCase("refund");
        }
        String bangla = "\u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE";
        assertThat(messages.sms(NotificationEventType.ORDER_REJECTED, rejected(bangla, null))).endsWith("Reason: " + bangla);
        // Any payment method renders: the text has no payment wording.
        var card = new OrderMessage(TRACKING, new BigDecimal("10.00"), "CARD", "01700000000", null, "x", null);
        assertThat(messages.sms(NotificationEventType.ORDER_REJECTED, card)).endsWith("Reason: x");
    }

    // Ticket 40
    @Test
    void theOutForDeliveryNoticeCarriesTheTrackingNumberAndTheCashToCollect() {
        var order = order("1250.5", "buyer@example.test");
        String sms = messages.sms(NotificationEventType.ORDER_OUT_FOR_DELIVERY, order);
        assertThat(sms).isEqualTo("Medi Wish: your order " + TRACKING
                + " is out for delivery. Please keep Tk 1250.50 ready in cash.");
        assertGsm7(sms);
        assertThat(messages.sms(NotificationEventType.ORDER_OUT_FOR_DELIVERY, order("99999999999.99", null)))
                .hasSizeLessThanOrEqualTo(160);
        assertThat(messages.emailSubject(NotificationEventType.ORDER_OUT_FOR_DELIVERY, order))
                .isEqualTo("Your Medi Wish order " + TRACKING + " is out for delivery");
        assertThat(messages.emailBody(NotificationEventType.ORDER_OUT_FOR_DELIVERY, order))
                .isEqualTo("Medi Wish: your order " + TRACKING + " is out for delivery.\n\nTracking Number: "
                        + TRACKING + "\nCash to pay on delivery: Tk 1250.50");
        // The text speaks of cash, so another payment method refuses as for ORDER_PLACED.
        var card = new OrderMessage(TRACKING, new BigDecimal("10.00"), "CARD", "01700000000", null, null, null);
        assertThatThrownBy(() -> messages.sms(NotificationEventType.ORDER_OUT_FOR_DELIVERY, card))
                .isInstanceOf(IllegalStateException.class);
    }

    // Ticket 41 U-B8 (OD1, D24): the pinned texts carry only the Tracking Number, never an amount or a note.
    @Test
    void theOutcomeNoticesCarryOnlyTheTrackingNumber() {
        var order = order("1250.5", "buyer@example.test");
        String[][] texts = {
                {"ORDER_DELIVERED", "Medi Wish: your order " + TRACKING
                        + " has been delivered. Thank you for shopping with us.",
                        "Your Medi Wish order " + TRACKING + " has been delivered"},
                {"ORDER_DELIVERY_FAILED", "Medi Wish: we could not deliver your order " + TRACKING
                        + ". Our team will contact you about the next step.",
                        "We could not deliver your Medi Wish order " + TRACKING},
                {"ORDER_RETURNED", "Medi Wish: your order " + TRACKING
                        + " was not delivered and has come back to our store.",
                        "Your Medi Wish order " + TRACKING + " was not delivered"}};
        for (String[] text : texts) {
            var type = NotificationEventType.valueOf(text[0]);
            String sms = messages.sms(type, order);
            assertThat(sms).as(text[0]).isEqualTo(text[1]).hasSizeLessThanOrEqualTo(160);
            assertGsm7(sms);
            assertThat(messages.emailBody(type, order)).as(text[0]).isEqualTo(text[1]);
            assertThat(messages.emailSubject(type, order)).as(text[0]).isEqualTo(text[2]);
            for (String rendered : new String[] {sms, messages.emailSubject(type, order)}) {
                assertThat(rendered).doesNotContain("1250", "Tk", "buyer@example.test", "01700000000")
                        .doesNotContainIgnoringCase("password").doesNotContainIgnoringCase("refund");
            }
            // No payment wording, so any payment method renders.
            var card = new OrderMessage(TRACKING, new BigDecimal("10.00"), "CARD", "01700000000", null, null, null);
            assertThat(messages.sms(type, card)).as(text[0]).isEqualTo(text[1]);
        }
    }

    // Ticket 38 U-B6 (D12, OQ1 default): the cancellation notice carries only the Tracking Number, never a reason.
    @Test
    void theCancellationNoticeCarriesOnlyTheTrackingNumber() {
        var order = rejected("Synthetic staff reason", "buyer@example.test");
        String text = "Medi Wish: your order " + TRACKING + " has been cancelled.";
        String sms = messages.sms(NotificationEventType.ORDER_CANCELLED, order);
        assertThat(sms).isEqualTo(text).hasSizeLessThanOrEqualTo(160);
        assertGsm7(sms);
        assertThat(messages.emailBody(NotificationEventType.ORDER_CANCELLED, order)).isEqualTo(text);
        assertThat(messages.emailSubject(NotificationEventType.ORDER_CANCELLED, order))
                .isEqualTo("Your Medi Wish order " + TRACKING + " has been cancelled");
        for (String rendered : new String[] {sms, messages.emailSubject(NotificationEventType.ORDER_CANCELLED, order),
                messages.emailBody(NotificationEventType.ORDER_CANCELLED, order)}) {
            assertThat(rendered).doesNotContain("Synthetic", "Reason", "10.00", "Tk", "buyer@example.test",
                    "01700000000").doesNotContainIgnoringCase("password").doesNotContainIgnoringCase("refund");
        }
    }

    // Ticket 39 U-B9 (A5, OQ3 default): the revision notice carries only the Tracking Number, never the note or changes.
    @Test
    void theRevisionNoticeCarriesOnlyTheTrackingNumber() {
        var order = rejected("Synthetic agreement note", "buyer@example.test");
        String sms = messages.sms(NotificationEventType.ORDER_REVISED, order);
        assertThat(sms).isEqualTo("Medi Wish: your order " + TRACKING + " has been changed as agreed with you.")
                .hasSizeLessThanOrEqualTo(160);
        assertGsm7(sms);
        String subject = messages.emailSubject(NotificationEventType.ORDER_REVISED, order);
        String body = messages.emailBody(NotificationEventType.ORDER_REVISED, order);
        assertThat(subject).isEqualTo("Your Medi Wish order " + TRACKING + " has been changed");
        assertThat(body).startsWith(sms);
        for (String rendered : new String[] {sms, subject, body}) {
            assertThat(rendered).doesNotContain("Synthetic", "10.00", "Tk", "buyer@example.test", "01700000000")
                    .doesNotContainIgnoringCase("password").doesNotContainIgnoringCase("refund");
        }
    }

    // U-B5
    @Test
    void aRejectionNoticeWithoutAReasonThrowsForTheWorkerToRecordAsLocalFailure() {
        assertThatThrownBy(() -> messages.sms(NotificationEventType.ORDER_REJECTED, rejected(null, null)))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> messages.emailBody(NotificationEventType.ORDER_REJECTED, rejected(null, "a@b.test")))
                .isInstanceOf(IllegalStateException.class);
    }

    // U-N10, as changed by Ticket 34 U-B4: the keys of the channels each type can use.
    @Test
    void everyEventTypeHasTheKeysOfItsChannels() {
        var bundle = bundle();
        for (var type : NotificationEventType.values()) {
            String[] parts = switch (type) {
                case ORDER_PLACED -> new String[] {"sms", "email.subject", "email.body"};
                case ORDER_CONFIRMED -> new String[] {"email.subject", "email.body"};
                case ORDER_REJECTED, ORDER_OUT_FOR_DELIVERY, ORDER_DELIVERED, ORDER_DELIVERY_FAILED, ORDER_RETURNED,
                     ORDER_CANCELLED, ORDER_REVISED, REFUND_REQUESTED, REFUND_APPROVED, REFUND_REJECTED,
                     REFUND_COMPLETED ->
                        new String[] {"sms", "email.subject", "email.body"};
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
        var card = new OrderMessage(TRACKING, new BigDecimal("10.00"), "CARD", "01700000000", null, null, null);
        assertThatThrownBy(() -> messages.sms(NotificationEventType.ORDER_PLACED, card))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> messages.sms(NotificationEventType.ORDER_PLACED, order("1.005", null)))
                .isInstanceOf(ArithmeticException.class);
    }

    // Ticket 35 U-B8 (OD7, section 9): the request notice carries the Tracking Number only, and every subject too.
    @Test
    void theRefundRequestNoticeCarriesOnlyTheTrackingNumber() {
        var order = order("1250.5", "buyer@example.test");
        String text = "Medi Wish: we received your refund request for order " + TRACKING
                + ". We will tell you our decision.";
        String sms = messages.sms(NotificationEventType.REFUND_REQUESTED, order);
        assertThat(sms).isEqualTo(text).hasSizeLessThanOrEqualTo(160);
        assertGsm7(sms);
        assertThat(messages.emailBody(NotificationEventType.REFUND_REQUESTED, order)).isEqualTo(text);
        assertThat(messages.emailSubject(NotificationEventType.REFUND_REQUESTED, order))
                .isEqualTo("Refund request received for Medi Wish order " + TRACKING);
        assertThat(sms).doesNotContain("1250", "buyer@example.test", "01700000000").doesNotContainIgnoringCase("refunded");
    }

    // Ticket 35 U-B8: the amount is the scale-2 plain string, never grouped or trimmed by MessageFormat.
    @Test
    void theRefundApprovalNoticeCarriesThePlainApprovedAmount() {
        String sms = messages.sms(NotificationEventType.REFUND_APPROVED, approved("1040.00"));
        assertThat(sms).isEqualTo("Medi Wish: a refund of Tk 1040.00 for order " + TRACKING
                + " is approved. The money has not been sent yet.").hasSizeLessThanOrEqualTo(160);
        assertGsm7(sms);
        assertThat(messages.emailBody(NotificationEventType.REFUND_APPROVED, approved("1040.00"))).isEqualTo(sms);
        assertThat(messages.sms(NotificationEventType.REFUND_APPROVED, approved("200"))).contains("Tk 200.00 ");
        assertThat(messages.sms(NotificationEventType.REFUND_APPROVED, approved("99999999999.99")))
                .contains("Tk 99999999999.99 ").hasSizeLessThanOrEqualTo(160);
        String subject = messages.emailSubject(NotificationEventType.REFUND_APPROVED, approved("1040.00"));
        assertThat(subject).isEqualTo("Refund approved for Medi Wish order " + TRACKING).doesNotContain("1040");
        assertThatThrownBy(() -> messages.sms(NotificationEventType.REFUND_APPROVED, order("10", null)))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> messages.emailBody(NotificationEventType.REFUND_APPROVED, order("10", "a@b.test")))
                .isInstanceOf(IllegalStateException.class);
    }

    // Ticket 36 U-B8 (D14): the Refund's amount is the plain scale-2 string; the subject holds the Tracking Number only
    @Test
    void theRefundCompletedNoticeCarriesThePlainRefundedAmount() {
        String sms = messages.sms(NotificationEventType.REFUND_COMPLETED, approved("1040.00"));
        assertThat(sms).isEqualTo("Medi Wish: Tk 1040.00 for order " + TRACKING + " has been refunded to you.")
                .hasSizeLessThanOrEqualTo(160);
        assertGsm7(sms);
        assertThat(messages.emailBody(NotificationEventType.REFUND_COMPLETED, approved("1040.00"))).isEqualTo(sms);
        assertThat(messages.sms(NotificationEventType.REFUND_COMPLETED, approved("200"))).contains("Tk 200.00 ");
        assertThat(messages.sms(NotificationEventType.REFUND_COMPLETED, approved("99999999999.99")))
                .contains("Tk 99999999999.99 ").hasSizeLessThanOrEqualTo(160);
        String subject = messages.emailSubject(NotificationEventType.REFUND_COMPLETED, approved("1040.00"));
        assertThat(subject).isEqualTo("Refund sent for Medi Wish order " + TRACKING).doesNotContain("1040");
        assertThatThrownBy(() -> messages.sms(NotificationEventType.REFUND_COMPLETED, order("10", null)))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> messages.emailBody(NotificationEventType.REFUND_COMPLETED, order("10", "a@b.test")))
                .isInstanceOf(IllegalStateException.class);
    }

    // Ticket 35 U-B8: the staff reason is rendered verbatim in the texts and never in the subject.
    @Test
    void theRefundRejectionNoticeCarriesTheReasonVerbatimButNotInTheSubject() {
        String reason = "Synthetic: we couldn't check {0} and '{1}'\nPlease contact us";
        var order = rejected(reason, "buyer@example.test");
        String text = "Medi Wish: a refund for order " + TRACKING + " was not approved. Reason: " + reason;
        assertThat(messages.sms(NotificationEventType.REFUND_REJECTED, order)).isEqualTo(text);
        assertThat(messages.emailBody(NotificationEventType.REFUND_REJECTED, order)).isEqualTo(text);
        assertThat(messages.emailSubject(NotificationEventType.REFUND_REJECTED, order))
                .isEqualTo("Refund not approved for Medi Wish order " + TRACKING).doesNotContain("Synthetic", "\n");
        assertThatThrownBy(() -> messages.sms(NotificationEventType.REFUND_REJECTED, rejected(null, null)))
                .isInstanceOf(IllegalStateException.class);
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

    @Test
    void thePlacedOrderTextIsTheGoldenEnglishUnderABengaliDefaultLanguage() {
        Locale saved = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag("bn-BD"));
            var underBangla = new OrderMessages(sourceWithSystemFallback(true));

            assertThat(underBangla.sms(NotificationEventType.ORDER_PLACED, order("29.25", null)))
                    .isEqualTo("Medi Wish: your order MW-7K2D-9QXA is placed. Total Tk 29.25, cash on delivery. "
                            + "Keep your Tracking Number to follow your order.");
            var email = order("1250.5", "buyer@example.test");
            assertThat(underBangla.emailSubject(NotificationEventType.ORDER_PLACED, email))
                    .isEqualTo("Your Medi Wish order MW-7K2D-9QXA");
            assertThat(underBangla.emailBody(NotificationEventType.ORDER_PLACED, email)).isEqualTo(
                    "Thank you for your order with Medi Wish.\n\nTracking Number: MW-7K2D-9QXA\nTotal: Tk 1250.50\n"
                            + "Payment: cash on delivery\n\nKeep your Tracking Number to follow your order.");
        } finally {
            Locale.setDefault(saved);
        }
    }

    @Test
    void theRootEnglishBundleHoldsEveryNotificationKeyTheRendererNeeds() {
        var root = ResourceBundle.getBundle("messages", Locale.ROOT);
        for (NotificationEventType type : NotificationEventType.values()) {
            boolean anyPart = false;
            for (String part : new String[] {"sms", "email.subject", "email.body"}) {
                anyPart |= root.containsKey("notification." + type + "." + part);
            }
            assertThat(anyPart).as(type + " has a template in the English base bundle").isTrue();
        }
    }
}
