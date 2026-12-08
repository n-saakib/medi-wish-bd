package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 30: the guest Order tracking request shapes and cookie handling of the checkout IT helper. */
class CheckoutApiTest {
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
