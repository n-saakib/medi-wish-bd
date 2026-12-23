package bd.mediwish.order;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 33 U-B4: the detail's exact JSON keys and order (contract 4.3; the page's are OrderHistoryControllerTest's),
 * money and instant text. Ticket 38
 * U-B7: {@code cancellation} follows {@code status} in the account detail and the guest view. Ticket 35 U-B4: the
 * customer {@code payment} after {@code delivery} (A6), the state mapping, the fields shown per state, the request
 * button rule and text forms without an amount or reason.
 */
class OrderHistoryViewsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c");

    // U-B4; Ticket 39 U-B7 (D13): a revised line shows current and original figures (down to 0), no note or actor
    @Test
    void aDetailHasExactlyTheContractKeysInOrder() {
        var detail = new OrderHistoryViews.OrderDetail(ID, "MW-7K3Q-92XD", "PLACED", null, "COD",
                "2026-12-06T09:15:30.123456Z", List.of(),
                OrderHistoryViews.Summary.of(new BigDecimal("189"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("206.25"), new BigDecimal("233.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01712345678", "House 12, Road 5", "Dhaka"),
                OrderHistoryViews.CustomerPayment.NONE)
                .withLines(List.of(OrderHistoryViews.OrderLine.of("Napa Extra 500", "Strip of 10 tablets", 2, 3,
                        new BigDecimal("27.00"), new BigDecimal("54.00")),
                        OrderHistoryViews.OrderLine.of("Napa", "Strip", 0, 3, new BigDecimal("27.00"), BigDecimal.ZERO)))
                .withCancellation(CancellationRules.Option.SELF_SERVICE);
        assertThat(JSON.writeValueAsString(detail)).isEqualTo("{\"id\":\"3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c\","
                + "\"trackingNumber\":\"MW-7K3Q-92XD\",\"status\":\"PLACED\",\"cancellation\":\"SELF_SERVICE\","
                + "\"paymentMethod\":\"COD\","
                + "\"placedAt\":\"2026-12-06T09:15:30.123456Z\",\"lines\":[{\"name\":\"Napa Extra 500\","
                + "\"saleUnit\":\"Strip of 10 tablets\",\"quantity\":2,\"originalQuantity\":3,\"unitPrice\":\"27.00\","
                + "\"lineTotal\":\"54.00\"},{\"name\":\"Napa\",\"saleUnit\":\"Strip\",\"quantity\":0,"
                + "\"originalQuantity\":3,\"unitPrice\":\"27.00\",\"lineTotal\":\"0.00\"}],\"summary\":{\"items\":\"189.00\",\"saving\":\"0.00\","
                + "\"deliveryFee\":\"17.25\",\"total\":\"206.25\",\"originalTotal\":\"233.25\"},"
                + "\"delivery\":{\"recipientName\":\"Rahim Uddin\",\"mobile\":\"01712345678\","
                + "\"addressLine\":\"House 12, Road 5\",\"city\":\"Dhaka\"},"
                + "\"payment\":{\"paid\":null,\"refunded\":\"0.00\",\"canRequestRefund\":false,\"refund\":null}}");
        var paid = detail.withPayment(OrderHistoryViews.CustomerPayment.of(new BigDecimal("316"), new BigDecimal("0.00"),
                OrderHistoryViews.CustomerRefund.of("PENDING_REVIEW", null, "Wrong strip", null,
                        Instant.parse("2026-12-06T10:00:00Z"), null, null, null)));
        assertThat(JSON.writeValueAsString(paid.payment())).isEqualTo("{\"paid\":\"316.00\",\"refunded\":\"0.00\","
                + "\"canRequestRefund\":false,\"refund\":{\"state\":\"REQUESTED\",\"amount\":null,"
                + "\"reason\":\"Wrong strip\",\"decisionReason\":null,\"requestedAt\":\"2026-12-06T10:00:00Z\","
                + "\"earlierRejectionReason\":null,\"refundedOn\":null}}");
        assertThat(JSON.writeValueAsString(OrderHistoryViews.TrackedOrder.of(paid)))
                .startsWith("{\"trackingNumber\":").contains(",\"delivery\":{")
                .endsWith("\"earlierRejectionReason\":null,\"refundedOn\":null}}}")
                .doesNotContain("3f2a9c1e");
    }

    // Ticket 35 U-B4 (A6, OD8, OD15, OD22)
    @Test
    void theCustomerPaymentShowsOnlyWhatEachStateAllows() {
        Instant at = Instant.parse("2026-12-06T10:00:00Z");
        BigDecimal zero = new BigDecimal("0.00");
        var none = OrderHistoryViews.CustomerPayment.of(null, zero, null);
        assertThat(none).isEqualTo(new OrderHistoryViews.CustomerPayment(null, "0.00", false, null));
        assertThat(OrderHistoryViews.CustomerPayment.of(new BigDecimal("67.25"), zero, null))
                .isEqualTo(new OrderHistoryViews.CustomerPayment("67.25", "0.00", true, null));

        var approved = OrderHistoryViews.CustomerRefund.of("APPROVED", new BigDecimal("200"), "Wrong strip",
                "Cash counted", at, "ignored", null, null);
        assertThat(approved).isEqualTo(new OrderHistoryViews.CustomerRefund("APPROVED", "200.00", "Wrong strip", null,
                "2026-12-06T10:00:00Z", null, null));
        var rejected = OrderHistoryViews.CustomerRefund.of("REJECTED", null, "Wrong strip", "Not eligible", at,
                "ignored", null, null);
        assertThat(rejected).isEqualTo(new OrderHistoryViews.CustomerRefund("REJECTED", null, "Wrong strip",
                "Not eligible", "2026-12-06T10:00:00Z", null, null));
        var excess = OrderHistoryViews.CustomerRefund.of("PENDING_REVIEW", null, null, null, at, "Not eligible",
                null, null);
        assertThat(excess).isEqualTo(new OrderHistoryViews.CustomerRefund("REQUESTED", null, null, null,
                "2026-12-06T10:00:00Z", "Not eligible", null));
        // Ticket 36 (A4): COMPLETED reads REFUNDED with the Refund's amount (not the approval) and the money date.
        var refunded = OrderHistoryViews.CustomerRefund.of("COMPLETED", new BigDecimal("200"), "Wrong strip",
                "ignored", at, "ignored", new BigDecimal("150"), "2026-12-13");
        assertThat(refunded).isEqualTo(new OrderHistoryViews.CustomerRefund("REFUNDED", "150.00", "Wrong strip", null,
                "2026-12-06T10:00:00Z", null, "2026-12-13"));
        assertThat(refunded.toString()).isEqualTo("CustomerRefund[state=REFUNDED]").doesNotContain("150", "2026");

        // Open (requested or approved) hides the button; a rejection shows it again while C - R > 0.
        assertThat(OrderHistoryViews.CustomerPayment.of(new BigDecimal("316"), zero, excess).canRequestRefund())
                .isFalse();
        assertThat(OrderHistoryViews.CustomerPayment.of(new BigDecimal("316"), zero, approved).canRequestRefund())
                .isFalse();
        assertThat(OrderHistoryViews.CustomerPayment.of(new BigDecimal("316"), zero, rejected).canRequestRefund())
                .isTrue();
        // A request that outlived a void: no paid line and no button.
        assertThat(OrderHistoryViews.CustomerPayment.of(null, zero, rejected))
                .isEqualTo(new OrderHistoryViews.CustomerPayment(null, "0.00", false, rejected));
        assertThat(OrderHistoryViews.CustomerPayment.of(null, zero, excess).paid()).isNull();
        // Ticket 36: R shows as paid minus nothing; the button stays while C - R > 0 and goes at C - R = 0.
        assertThat(OrderHistoryViews.CustomerPayment.of(new BigDecimal("316"), new BigDecimal("150"), refunded))
                .isEqualTo(new OrderHistoryViews.CustomerPayment("316.00", "150.00", true, refunded));
        assertThat(OrderHistoryViews.CustomerPayment.of(new BigDecimal("316"), new BigDecimal("316"), refunded)
                .canRequestRefund()).isFalse();

        assertThat(approved.toString()).isEqualTo("CustomerRefund[state=APPROVED]").doesNotContain("200", "Wrong");
        assertThat(OrderHistoryViews.CustomerPayment.of(new BigDecimal("316"), zero, rejected).toString())
                .isEqualTo("CustomerPayment[canRequestRefund=true]").doesNotContain("316", "Not eligible");
    }

    // Ticket 30 U-B4, Ticket 38 U-B7: the tracked Order is the detail without its id, with cancellation after status
    @Test
    void theGuestViewCarriesTheCancellationOptionAfterTheStatus() {
        var detail = new OrderHistoryViews.OrderDetail(ID, "MW-7K3Q-92XD", "CONFIRMED", null, "COD",
                "2026-12-06T09:15:30.123456Z",
                List.of(OrderHistoryViews.OrderLine.of("Napa", "Strip", 2, 2, BigDecimal.ONE, new BigDecimal("2"))),
                OrderHistoryViews.Summary.of(BigDecimal.ONE, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ONE,
                        BigDecimal.ONE),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01712345678", "House 12, Road 5", "Dhaka"),
                OrderHistoryViews.CustomerPayment.NONE).withCancellation(CancellationRules.Option.SELF_SERVICE);
        var view = OrderHistoryViews.TrackedOrder.of(detail);
        var tracked = JSON.valueToTree(view);
        assertThat(tracked.propertyNames()).containsExactly("trackingNumber", "status", "cancellation",
                "paymentMethod", "placedAt", "lines", "summary", "delivery", "payment");
        assertThat(tracked.get("cancellation").asString()).isEqualTo("SELF_SERVICE");
        assertThat(view.trackingNumber()).isEqualTo(detail.trackingNumber());
        assertThat(view.lines()).isEqualTo(detail.lines());
        assertThat(detail.withLines(List.of()).cancellation()).isEqualTo("SELF_SERVICE");
        assertThat(view.toString()).doesNotContain(ID.toString());
        assertThat(new OrderHistoryViews.GuestCredential(ID, "$argon2id$stored", 4).toString())
                .doesNotContain(ID.toString(), "argon2", "4");
    }

    // U-B4
    @Test
    void moneyHasTwoDecimalsAndPlacedAtIsTheInstantText() {
        assertThat(OrderHistoryViews.money(new BigDecimal("17.2"))).isEqualTo("17.20");
        assertThat(OrderHistoryViews.money(BigDecimal.ZERO)).isEqualTo("0.00");
        assertThat(OrderHistoryViews.money(new BigDecimal("1E+2"))).isEqualTo("100.00");
        for (String placedAt : new String[] {"2026-12-06T09:15:30.123456Z", "2026-12-06T09:15:30.123Z",
                "2026-12-06T09:15:30Z"}) {
            assertThat(OrderHistoryViews.OrderListItem.of(ID, "MW-7K3Q-92XD", "PLACED", Instant.parse(placedAt),
                    BigDecimal.ONE).placedAt()).isEqualTo(placedAt);
        }
    }
}
