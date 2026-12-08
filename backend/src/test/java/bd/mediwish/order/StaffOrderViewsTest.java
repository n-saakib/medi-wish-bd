package bd.mediwish.order;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 34 U-B3: derived Order type, review and payment, money and time formats, history order, and the exact JSON
 * key sets of contract 4.2 and 4.3 with no customer identity.
 */
class StaffOrderViewsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
    private static final Instant PLACED = Instant.parse("2026-12-08T04:42:10.123456Z");
    private static final Instant CONFIRMED = Instant.parse("2026-12-08T05:10:02.000001Z");
    private static final Set<String> FORBIDDEN = Set.of("customerUserId", "userId", "username", "email",
            "savedAddresses", "guestBindingHash", "guestPasswordVerifier", "placementId", "requestFingerprint",
            "pricedOn", "itemId", "discountId", "discountKind", "discountValue", "mrp", "sellingPrice");

    // U-B3
    @Test
    void theQueueItemDerivesTypeAndReviewAndFormatsMoneyAndTime() {
        var guest = StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, true, "PLACED", true, "COD",
                new BigDecimal("67.25"));
        assertThat(guest).isEqualTo(new StaffOrderViews.QueueItem(ID, "MW-7K3Q-92XD", "2026-12-08T04:42:10.123456Z",
                "GUEST", "PLACED", "PENDING", "COD", "67.25"));
        var account = StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, false, "CONFIRMED", false, "COD",
                new BigDecimal("100"));
        assertThat(account.orderType()).isEqualTo("ACCOUNT");
        assertThat(account.review()).isEqualTo("NOT_REQUIRED");
        assertThat(account.total()).isEqualTo("100.00");
        assertThatThrownBy(() -> StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, false, "PLACED", false,
                "COD", new BigDecimal("1.005"))).isInstanceOf(ArithmeticException.class);
    }

    // U-B3
    @Test
    void theDetailDerivesReviewFromTheLinesAndKeepsPaymentUncollected() {
        var flagged = detail(List.of(line(false), line(true)), List.of());
        assertThat(flagged.review()).isEqualTo("PENDING");
        assertThat(flagged.payment()).isEqualTo(new StaffOrderViews.Payment("COD", "NOT_COLLECTED"));
        assertThat(flagged.orderType()).isEqualTo("GUEST");
        assertThat(detail(List.of(line(false)), List.of()).review()).isEqualTo("NOT_REQUIRED");
    }

    // U-B3
    @Test
    void theHistoryIsThePlacementThenTheStoredChangesInOrder() {
        var changes = new ArrayList<>(List.of(StaffOrderViews.HistoryEntry.of("CONFIRMED", CONFIRMED, "moderator.m")));
        var detail = detail(List.of(line(false)), changes);
        changes.clear();
        assertThat(detail.history()).containsExactly(
                new StaffOrderViews.HistoryEntry("PLACED", "2026-12-08T04:42:10.123456Z", null),
                new StaffOrderViews.HistoryEntry("CONFIRMED", "2026-12-08T05:10:02.000001Z", "moderator.m"));
    }

    // U-B3
    @Test
    void theJsonHoldsExactlyTheContractKeysAndNoCustomerIdentity() {
        var item = JSON.valueToTree(StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, true, "PLACED", false,
                "COD", new BigDecimal("67.25")));
        assertThat(item.propertyNames()).containsExactly("id", "trackingNumber", "placedAt", "orderType", "status",
                "review", "paymentMethod", "total");
        JsonNode page = JSON.valueToTree(new StaffOrderViews.QueuePage(List.of(), 0, 20, 0));
        assertThat(page.propertyNames()).containsExactly("items", "page", "size", "totalItems");

        JsonNode detail = JSON.valueToTree(detail(List.of(line(true)),
                List.of(StaffOrderViews.HistoryEntry.of("CONFIRMED", CONFIRMED, null))));
        assertThat(detail.propertyNames()).containsExactly("id", "trackingNumber", "version", "orderType", "status",
                "review", "payment", "placedAt", "lines", "summary", "delivery", "history", "guestAccess");
        assertThat(detail.get("payment").propertyNames()).containsExactly("method", "state");
        assertThat(detail.get("lines").get(0).propertyNames()).containsExactly("name", "genericName", "saleUnit",
                "quantity", "unitPrice", "lineTotal", "requiresReview");
        assertThat(detail.get("summary").propertyNames()).containsExactly("items", "saving", "deliveryFee", "total");
        assertThat(detail.get("delivery").propertyNames())
                .containsExactly("recipientName", "mobile", "addressLine", "city");
        assertThat(detail.get("history").get(1).propertyNames()).containsExactly("status", "at", "actor");
        assertThat(detail.get("history").get(1).get("actor").isNull()).isTrue();
        assertThat(detail.get("guestAccess").propertyNames()).containsExactly("credentialVersion");
        assertThat(detail.get("guestAccess").get("credentialVersion").intValue()).isEqualTo(1);
        assertThat(detail.get("version").isIntegralNumber()).isTrue();
        assertThat(keys(detail)).doesNotContainAnyElementsOf(FORBIDDEN);
        assertThat(keys(item)).doesNotContainAnyElementsOf(FORBIDDEN);
    }

    private static StaffOrderViews.OrderDetail detail(List<StaffOrderViews.OrderLine> lines,
                                                      List<StaffOrderViews.HistoryEntry> changes) {
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", 1, true, "PLACED", "COD", PLACED,
                OrderHistoryViews.Summary.of(new BigDecimal("50"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1);
        return StaffOrderViews.detail(header, lines, changes);
    }

    private static StaffOrderViews.OrderLine line(boolean requiresReview) {
        return StaffOrderViews.OrderLine.of("Napa Extra 500 mg", "Paracetamol + Caffeine", "Strip of 10 tablets", 2,
                new BigDecimal("25"), new BigDecimal("50"), requiresReview);
    }

    private static Set<String> keys(JsonNode node) {
        var keys = new java.util.HashSet<String>();
        if (node.isObject()) for (String name : node.propertyNames()) {
            keys.add(name);
            keys.addAll(keys(node.get(name)));
        }
        if (node.isArray()) for (JsonNode element : node) keys.addAll(keys(element));
        return keys;
    }
}
