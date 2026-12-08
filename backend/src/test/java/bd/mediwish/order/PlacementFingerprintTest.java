package bd.mediwish.order;

import bd.mediwish.address.AddressFields;
import bd.mediwish.catalog.PublicCartRequests.Line;
import bd.mediwish.order.CheckoutRequest.Mode;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 25 U-B5: the versioned, length-prefixed fingerprint of a normalized placement request (E4). */
class PlacementFingerprintTest {
    private static final UUID PLACEMENT = UUID.randomUUID();
    private static final UUID A = UUID.randomUUID();
    private static final UUID B = UUID.randomUUID();
    private static final UUID SAVED = UUID.randomUUID();
    private static final AddressFields ADDRESS = new AddressFields(null, "Rahim Uddin", "01712345678", "House 12", "Dhaka");
    /** SHA-256 of {@code v1|GUEST|COD|1.00|lines=1|...x1|manual|1:A|11:01712345678|1:B|5:Dhaka}, as Ticket 25 wrote it. */
    private static final String GOLDEN_COD = "b331e4d0b9d360d7e639c5eaf5ab48a1dacd2c19d3cdfe3f0f1fc24cccc78d9b";

    // U-B5
    @Test
    void identicalRequestsMatchAndEverySingleChangeDiffers() {
        var base = request(List.of(new Line(A, 2), new Line(B, 1)), null, ADDRESS, "206.25");
        String fingerprint = PlacementFingerprint.of(Mode.GUEST, base);
        assertThat(fingerprint).matches("[0-9a-f]{64}");
        assertThat(PlacementFingerprint.of(Mode.GUEST,
                request(List.of(new Line(A, 2), new Line(B, 1)), null, ADDRESS, "206.25"))).isEqualTo(fingerprint);
        assertThat(PlacementFingerprint.of(Mode.GUEST,
                request(List.of(new Line(A, 2), new Line(B, 1)), null, ADDRESS, "206.250"))).isEqualTo(fingerprint);

        var changed = List.of(
                request(List.of(new Line(A, 3), new Line(B, 1)), null, ADDRESS, "206.25"),
                request(List.of(new Line(A, 2), new Line(UUID.randomUUID(), 1)), null, ADDRESS, "206.25"),
                request(List.of(new Line(B, 1), new Line(A, 2)), null, ADDRESS, "206.25"),
                request(List.of(new Line(A, 2), new Line(B, 1)), null,
                        new AddressFields(null, "Rahim Uddin", "01712345679", "House 12", "Dhaka"), "206.25"),
                request(List.of(new Line(A, 2), new Line(B, 1)), SAVED, null, "206.25"),
                request(List.of(new Line(A, 2), new Line(B, 1)), null, ADDRESS, "206.26"));
        for (var request : changed) assertThat(PlacementFingerprint.of(Mode.GUEST, request)).isNotEqualTo(fingerprint);
        assertThat(PlacementFingerprint.of(Mode.ACCOUNT, base)).isNotEqualTo(fingerprint);
        assertThat(PlacementFingerprint.of(Mode.ACCOUNT, request(base.lines(), SAVED, null, "206.25")))
                .isNotEqualTo(PlacementFingerprint.of(Mode.ACCOUNT, request(base.lines(), UUID.randomUUID(), null, "206.25")));
    }

    @Test
    void aBoundaryShiftBetweenAddressFieldsDiffers() {
        var left = request(List.of(new Line(A, 1)), null, new AddressFields(null, "ab", "01712345678", "c", "Dhaka"), "1.00");
        var right = request(List.of(new Line(A, 1)), null, new AddressFields(null, "a", "01712345678", "bc", "Dhaka"), "1.00");
        assertThat(PlacementFingerprint.of(Mode.GUEST, left)).isNotEqualTo(PlacementFingerprint.of(Mode.GUEST, right));
    }

    @Test
    void trailingSpacesAndUpperCaseIdsNormalizeToTheSameFingerprint() {
        ObjectNode plain = CheckoutRequestsTest.guestBody();
        ObjectNode noisy = CheckoutRequestsTest.guestBody();
        noisy.put("placementId", plain.get("placementId").asString().toUpperCase(Locale.ROOT));
        ((ObjectNode) noisy.get("lines").get(0)).put("productId",
                plain.get("lines").get(0).get("productId").asString().toUpperCase(Locale.ROOT));
        ((ObjectNode) noisy.get("address")).put("recipientName", " Rahim  Uddin  ").put("city", "Dhaka ");
        assertThat(PlacementFingerprint.of(Mode.GUEST, CheckoutRequests.parse(Mode.GUEST, noisy)))
                .isEqualTo(PlacementFingerprint.of(Mode.GUEST, CheckoutRequests.parse(Mode.GUEST, plain)));
    }

    // Ticket 32 U1 (D3): without an email the fingerprint is the pre-change v1 value, so stored Orders still replay.
    @Test
    void anEmailIsFingerprintedOnlyWhenGiven() {
        var fixed = new CheckoutRequest(UUID.fromString("6f1c2d1e-5b8a-4c51-9a55-0d3e7f2c9b10"),
                List.of(new Line(UUID.fromString("0d7f6a1e-1b2c-4d3e-8f40-5a6b7c8d9ea1"), 2)), null, ADDRESS,
                new BigDecimal("206.25"));
        // SHA-256 of "v1|GUEST|COD|206.25|lines=1|<id>x2|manual|11:Rahim Uddin|11:01712345678|8:House 12|5:Dhaka".
        String v1 = "f5db19b471b0f612a1d81672b3d0c1e61a70a6c32d6fc9f66c354f2a2863c6eb";
        assertThat(PlacementFingerprint.of(Mode.GUEST, fixed)).isEqualTo(v1);

        var withEmail = new CheckoutRequest(fixed.placementId(), fixed.lines(), null, ADDRESS, fixed.expectedTotal(),
                "guest@example.com");
        String emailed = PlacementFingerprint.of(Mode.GUEST, withEmail);
        assertThat(emailed).isNotEqualTo(v1).isEqualTo(PlacementFingerprint.sha256("v1|GUEST|COD|206.25|lines=1|"
                + "0d7f6a1e-1b2c-4d3e-8f40-5a6b7c8d9ea1x2|manual|11:Rahim Uddin|11:01712345678|8:House 12|5:Dhaka"
                + "|email:17:guest@example.com"));
        assertThat(PlacementFingerprint.of(Mode.GUEST, new CheckoutRequest(fixed.placementId(), fixed.lines(), null,
                ADDRESS, fixed.expectedTotal(), "other@example.com"))).isNotEqualTo(emailed);
    }

    // Ticket 27 U-B4: the payment method is part of the fingerprint; the COD form of a request is unchanged.
    @Test
    void thePaymentMethodIsPartOfTheFingerprintAndCodIsUnchanged() {
        var cod = request(List.of(new Line(A, 2)), null, ADDRESS, "206.25");
        var online = request(List.of(new Line(A, 2)), null, ADDRESS, "206.25", PaymentMethod.ONLINE);
        assertThat(PlacementFingerprint.of(Mode.GUEST, online)).isNotEqualTo(PlacementFingerprint.of(Mode.GUEST, cod));
        var golden = new CheckoutRequest(UUID.fromString("00000000-0000-4000-8000-000000000001"),
                List.of(new Line(UUID.fromString("00000000-0000-4000-8000-000000000002"), 1)), null,
                new AddressFields(null, "A", "01712345678", "B", "Dhaka"), new BigDecimal("1.00"), PaymentMethod.COD);
        assertThat(PlacementFingerprint.of(Mode.GUEST, golden)).isEqualTo(GOLDEN_COD);
    }

    private static CheckoutRequest request(List<Line> lines, UUID saved, AddressFields address, String total) {
        return request(lines, saved, address, total, PaymentMethod.COD);
    }

    private static CheckoutRequest request(List<Line> lines, UUID saved, AddressFields address, String total,
                                           PaymentMethod method) {
        return new CheckoutRequest(PLACEMENT, lines, saved, address, new BigDecimal(total), method);
    }
}
