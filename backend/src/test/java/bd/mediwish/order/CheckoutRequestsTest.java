package bd.mediwish.order;

import bd.mediwish.address.AddressFields;
import bd.mediwish.address.InvalidAddressException;
import bd.mediwish.catalog.InvalidCatalogException;
import bd.mediwish.catalog.PublicCartRequests.Line;
import bd.mediwish.order.CheckoutRequest.Mode;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 25 U-B1 to U-B4: the strict placement body (contract 4.2 and 4.4). */
class CheckoutRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID PLACEMENT = UUID.fromString("6f1c2d1e-5b8a-4c51-9a55-0d3e7f2c9b10");
    private static final UUID A = UUID.fromString("0d7f6a1e-1b2c-4d3e-8f40-5a6b7c8d9ea1");
    private static final UUID SAVED = UUID.fromString("3b2e1d7c-1b2c-4d3e-8f40-5a6b7c8d9ec4");

    // U-B1
    @Test
    void minimalGuestAndAccountBodiesWithOneAndFiftyLinesAreAccepted() {
        var guest = CheckoutRequests.parse(Mode.GUEST, guestBody());
        assertThat(guest.placementId()).isEqualTo(PLACEMENT);
        assertThat(guest.lines()).containsExactly(new Line(A, 2));
        assertThat(guest.savedAddressId()).isNull();
        assertThat(guest.address()).isEqualTo(new AddressFields(null, "Rahim Uddin", "01712345678",
                "House 12, Road 5", "Dhaka"));
        assertThat(guest.expectedTotal()).isEqualByComparingTo("206.25");

        var account = accountBody();
        var saved = CheckoutRequests.parse(Mode.ACCOUNT, account);
        assertThat(saved.savedAddressId()).isEqualTo(SAVED);
        assertThat(saved.address()).isNull();
        assertThat(CheckoutRequests.parse(Mode.ACCOUNT, guestBody()).address()).isNotNull();

        var fifty = guestBody();
        fifty.set("lines", lines(50));
        assertThat(CheckoutRequests.parse(Mode.GUEST, fifty).lines()).hasSize(50);
    }

    // U-B2
    @Test
    void unknownKeysBadIdsPaymentMethodsLineCountsAndQuantitiesAreRefused() {
        for (String key : List.of("price", "total", "name", "discount")) {
            var body = guestBody();
            body.put(key, "1.00");
            invalid(Mode.GUEST, body);
        }
        for (Object placement : new Object[] {null, "missing", "not-a-uuid", 5}) {
            var body = guestBody();
            if ("missing".equals(placement)) body.remove("placementId");
            else if (placement == null) body.putNull("placementId");
            else if (placement instanceof Integer number) body.put("placementId", number);
            else body.put("placementId", (String) placement);
            invalid(Mode.GUEST, body);
        }
        var online = guestBody();
        online.put("paymentMethod", "ONLINE");
        invalid(Mode.GUEST, online);
        var noPayment = guestBody();
        noPayment.remove("paymentMethod");
        invalid(Mode.GUEST, noPayment);
        for (int count : new int[] {0, 51}) {
            var body = guestBody();
            body.set("lines", lines(count));
            invalid(Mode.GUEST, body);
        }
        var duplicate = guestBody();
        duplicate.set("lines", JSON.createArrayNode().add(line(A.toString(), 1))
                .add(line(A.toString().toUpperCase(Locale.ROOT), 1)));
        invalid(Mode.GUEST, duplicate);
        for (JsonNode quantity : List.<JsonNode>of(JSON.getNodeFactory().numberNode(0),
                JSON.getNodeFactory().numberNode(100), JSON.getNodeFactory().stringNode("2"),
                JSON.getNodeFactory().numberNode(new BigDecimal("2.5")))) {
            var body = guestBody();
            var bad = JSON.createObjectNode().put("productId", A.toString());
            bad.set("quantity", quantity);
            body.set("lines", JSON.createArrayNode().add(bad));
            invalid(Mode.GUEST, body);
        }
        for (String raw : new String[] {"null", "[]", "\"x\""}) invalid(Mode.GUEST, JSON.readTree(raw));
    }

    // U-B3
    @Test
    void expectedTotalMustBeAStringWithTwoDecimals() {
        for (String total : new String[] {"249", "249.0", "-1.00", "249.001", "1e2", "", "123456789012.00"}) {
            var body = guestBody();
            body.put("expectedTotal", total);
            invalid(Mode.GUEST, body);
        }
        var number = guestBody();
        number.put("expectedTotal", new BigDecimal("249.00"));
        invalid(Mode.GUEST, number);
        var accepted = guestBody();
        accepted.put("expectedTotal", "12345678901.99");
        assertThat(CheckoutRequests.parse(Mode.GUEST, accepted).expectedTotal()).isEqualByComparingTo("12345678901.99");
    }

    // U-B4
    @Test
    void exactlyOneAddressSourceAndAValidNormalizedManualAddress() {
        var both = accountBody();
        both.set("address", address());
        invalid(Mode.ACCOUNT, both);
        var neither = guestBody();
        neither.remove("address");
        invalid(Mode.GUEST, neither);
        invalid(Mode.GUEST, accountBody());
        var badSaved = accountBody();
        badSaved.put("savedAddressId", "word");
        invalid(Mode.ACCOUNT, badSaved);
        var nullAddress = guestBody();
        nullAddress.putNull("address");
        invalid(Mode.GUEST, nullAddress);

        var labelled = guestBody();
        ((ObjectNode) labelled.get("address")).put("label", "Home");
        invalid(Mode.GUEST, labelled);
        // Ticket 65: an 11-digit Bengali mobile is accepted (next test); 10 or 12 Bengali digits, another script and a
        // Bengali letter stay refused.
        for (String mobile : new String[] {"+8801712345678", "0171234567", "017123456789",
                "০১৭১২৩৪৫৬৭", "০১৭১২৩৪৫৬৭৮৯", "০১৭১২৩৪৫৬৭অ", "ſ1712345678"}) {
            var body = guestBody();
            ((ObjectNode) body.get("address")).put("mobile", mobile);
            assertThatThrownBy(() -> CheckoutRequests.parse(Mode.GUEST, body)).isInstanceOf(InvalidAddressException.class);
        }
        var blankName = guestBody();
        ((ObjectNode) blankName.get("address")).put("recipientName", "   ");
        assertThatThrownBy(() -> CheckoutRequests.parse(Mode.GUEST, blankName)).isInstanceOf(InvalidAddressException.class);
        var missingCity = guestBody();
        ((ObjectNode) missingCity.get("address")).remove("city");
        assertThatThrownBy(() -> CheckoutRequests.parse(Mode.GUEST, missingCity))
                .isInstanceOf(InvalidAddressException.class);

        var spaced = guestBody();
        ((ObjectNode) spaced.get("address")).put("recipientName", "  Rahim    Uddin ").put("city", " Dhaka ");
        var normalized = CheckoutRequests.parse(Mode.GUEST, spaced).address();
        assertThat(normalized.recipientName()).isEqualTo("Rahim Uddin");
        assertThat(normalized.city()).isEqualTo("Dhaka");
        assertThat(CheckoutRequests.parse(Mode.GUEST, spaced).toString()).doesNotContain("Rahim", "0171", "Dhaka");
    }

    /** Ticket 65 U-B8 (inverts the old refusal): the delivery mobile reaches the address rules with Bengali digits mapped. */
    @Test
    void anElevenDigitBengaliDeliveryMobileIsAcceptedAndStoredInLatinDigits() {
        var body = guestBody();
        ((ObjectNode) body.get("address")).put("mobile", "০১৭১২৩৪৫৬৭৮");

        assertThat(CheckoutRequests.parse(Mode.GUEST, body).address().mobile()).isEqualTo("01712345678");
    }

    // Ticket 32 U1 (D3)
    @Test
    void theOptionalGuestEmailIsNormalizedAndAnythingElseIsRefused() {
        assertThat(CheckoutRequests.parse(Mode.GUEST, guestBody()).email()).isNull();
        var valid = guestBody();
        valid.put("email", "  Guest.Name+Tag@Example.COM ");
        var parsed = CheckoutRequests.parse(Mode.GUEST, valid);
        assertThat(parsed.email()).isEqualTo("guest.name+tag@example.com");
        assertThat(parsed.toString()).doesNotContain("guest", "example");

        String longest = "a".repeat(64) + "@" + "b".repeat(63) + "." + "c".repeat(63) + "." + "d".repeat(61);
        assertThat(longest).hasSize(254);
        var edge = guestBody();
        edge.put("email", longest);
        assertThat(CheckoutRequests.parse(Mode.GUEST, edge).email()).isEqualTo(longest);

        for (String bad : List.of("", "   ", "guest", "guest@", "@example.com", "guest@example", "a b@example.com",
                "guést@example.com", "a".repeat(64) + "@" + "b".repeat(63) + "." + "c".repeat(63) + "."
                        + "d".repeat(62))) {
            var body = guestBody();
            body.put("email", bad);
            invalid(Mode.GUEST, body);
        }
        for (JsonNode bad : List.<JsonNode>of(JSON.nullNode(), JSON.getNodeFactory().numberNode(5),
                JSON.getNodeFactory().booleanNode(true), JSON.createArrayNode().add("guest@example.com"),
                JSON.createObjectNode().put("to", "guest@example.com"))) {
            var body = guestBody();
            body.set("email", bad);
            invalid(Mode.GUEST, body);
        }
        var account = accountBody();
        account.put("email", "guest@example.com");
        invalid(Mode.ACCOUNT, account);
        var manualAccount = guestBody();
        manualAccount.put("email", "guest@example.com");
        invalid(Mode.ACCOUNT, manualAccount);
    }

    private static void invalid(Mode mode, JsonNode body) {
        assertThatThrownBy(() -> CheckoutRequests.parse(mode, body)).isInstanceOf(InvalidCatalogException.class);
    }

    static ObjectNode guestBody() {
        var body = JSON.createObjectNode();
        body.put("placementId", PLACEMENT.toString());
        body.put("paymentMethod", "COD");
        body.set("lines", JSON.createArrayNode().add(line(A.toString(), 2)));
        body.set("address", address());
        body.put("expectedTotal", "206.25");
        return body;
    }

    private static ObjectNode accountBody() {
        var body = guestBody();
        body.remove("address");
        body.put("savedAddressId", SAVED.toString());
        return body;
    }

    private static ObjectNode address() {
        return JSON.createObjectNode().put("recipientName", "Rahim Uddin").put("mobile", "01712345678")
                .put("addressLine", "House 12, Road 5").put("city", "Dhaka");
    }

    private static ObjectNode line(String id, int quantity) {
        return JSON.createObjectNode().put("productId", id).put("quantity", quantity);
    }

    private static ArrayNode lines(int count) {
        var lines = JSON.createArrayNode();
        IntStream.range(0, count).forEach(i -> lines.add(line(UUID.randomUUID().toString(), 1)));
        return lines;
    }
}
