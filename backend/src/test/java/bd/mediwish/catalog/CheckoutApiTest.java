package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 30: the guest Order tracking request shapes and cookie handling of the checkout IT helper. Ticket 27: the
 * placement body's payment method and the initiation body shape.
 */
class CheckoutApiTest {
    @Test
    void aPlacementBodyCarriesTheChosenPaymentMethodAndDefaultsToCod() {
        var id = UUID.randomUUID();
        var address = Map.<String, Object>of("recipientName", "R", "mobile", "01700000000", "addressLine", "A", "city", "C");
        assertThat(CheckoutApi.body(id, List.of(), address, "17.25")).containsEntry("paymentMethod", "COD");
        assertThat(CheckoutApi.body(id, List.of(), address, "17.25", "ONLINE")).containsEntry("paymentMethod", "ONLINE")
                .containsEntry("placementId", id).containsEntry("expectedTotal", "17.25");
    }

    @Test
    void anInitiationBodyIsExactlyTheThreeContractKeysInOrder() {
        var key = UUID.fromString("5d1c2b7a-8e9f-4a0b-b1c2-d3e4f5a6b7c8");
        assertThat(PublicCartQuoteIT.encode(CheckoutApi.attemptBody("MW-7K3D-9QXA", key, "117.25"))).isEqualTo(
                "{\"trackingNumber\":\"MW-7K3D-9QXA\",\"attemptKey\":\"5d1c2b7a-8e9f-4a0b-b1c2-d3e4f5a6b7c8\","
                        + "\"expectedAmount\":\"117.25\"}");
    }

    @Test
    void aLookupCarriesTheCsrfPairAndAJsonBodyOfExactlyTheTwoKeys() {
        assertThat(CheckoutApi.trackingHeaders("csrf-1", null, true)).isEqualTo(Map.of(
                "Cookie", "XSRF-TOKEN=csrf-1", "X-XSRF-TOKEN", "csrf-1", "Content-Type", "application/json"));
        assertThat(CheckoutApi.lookupBody("MW-7K3Q-92XD", "H4F7-PQ2M-X9QZ"))
                .isEqualTo("{\"trackingNumber\":\"MW-7K3Q-92XD\",\"password\":\"H4F7-PQ2M-X9QZ\"}");
    }

    @Test
    void aReadCarriesOnlyTheAccessCookieAndEndingAccessAddsTheCsrfPair() {
        assertThat(CheckoutApi.trackingHeaders(null, "a.b.c", false)).isEqualTo(Map.of("Cookie", "MW_GUEST_ORDER=a.b.c"));
        assertThat(CheckoutApi.trackingHeaders(null, null, false)).isEmpty();
        assertThat(CheckoutApi.trackingHeaders("csrf-1", "a.b.c", false)).isEqualTo(Map.of(
                "Cookie", "XSRF-TOKEN=csrf-1; MW_GUEST_ORDER=a.b.c", "X-XSRF-TOKEN", "csrf-1"));
    }

    @Test
    void theAccessCookieIsReadFromSetCookieAndAClearedOneIsEmpty() {
        assertThat(CheckoutApi.accessCookie(List.of("XSRF-TOKEN=x; Path=/api",
                "MW_GUEST_ORDER=eyJ.a-b_c.d; Path=/api/guest-orders; HttpOnly; SameSite=Strict"))).isEqualTo("eyJ.a-b_c.d");
        assertThat(CheckoutApi.accessCookie(List.of("MW_GUEST_ORDER=; Max-Age=0; Path=/api/guest-orders"))).isEmpty();
        assertThat(CheckoutApi.accessCookie(List.of("MW_GUEST_CHECKOUT=x; Path=/api/checkout"))).isNull();
        assertThat(CheckoutApi.accessCookie(List.of())).isNull();
        assertThatThrownBy(() -> CheckoutApi.accessCookie(List.of("MW_GUEST_ORDER=a; Path=/", "MW_GUEST_ORDER=b; Path=/")))
                .isInstanceOf(AssertionError.class);
    }
}
