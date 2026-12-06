package bd.mediwish.order;

import bd.mediwish.testsupport.TestAuthSettings;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.security.SecureRandom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 25 U-B19: the HttpOnly browser-session guest binding cookie and its hash (E2, O2). */
class GuestCheckoutCookieTest {
    private final GuestCheckoutCookie secure = new GuestCheckoutCookie(TestAuthSettings.properties(true), new SecureRandom());
    private final GuestCheckoutCookie local = new GuestCheckoutCookie(TestAuthSettings.properties(false), new SecureRandom());

    // U-B19
    @Test
    void aNewBindingIsARandomHttpOnlyLaxSessionCookieForCheckoutOnly() {
        String header = bind(secure, new MockHttpServletRequest());
        assertThat(header).matches("MW_GUEST_CHECKOUT=[A-Za-z0-9_-]{43}; Path=/api/checkout; Secure; HttpOnly; SameSite=Lax");
        assertThat(header).doesNotContain("Max-Age", "Expires");
        assertThat(bind(local, new MockHttpServletRequest())).doesNotContain("Secure").contains("HttpOnly", "SameSite=Lax");
        assertThat(value(header)).isNotEqualTo(value(bind(secure, new MockHttpServletRequest())));
    }

    @Test
    void anExistingUsableBindingIsReSetUnchangedAndAnUnusableOneReplaced() {
        String existing = "AbC_-0123456789abcdefghijklmnopqrstuvwxyzAB";
        assertThat(value(bind(secure, request(new Cookie(GuestCheckoutCookie.NAME, existing))))).isEqualTo(existing);
        assertThat(value(bind(secure, request(new Cookie(GuestCheckoutCookie.NAME, " "))))).isNotBlank().isNotEqualTo(" ");
        assertThat(value(bind(secure, request(new Cookie(GuestCheckoutCookie.NAME, "a"))))).hasSize(43);
        assertThat(value(bind(secure, request(new Cookie(GuestCheckoutCookie.NAME, existing),
                new Cookie(GuestCheckoutCookie.NAME, existing))))).isNotEqualTo(existing);
    }

    @Test
    void placementNeedsExactlyOneUsableBindingAndUsesOnlyItsSha256() {
        String value = "AbC_-0123456789abcdefghijklmnopqrstuvwxyzAB";
        String scope = secure.requireScope(request(new Cookie("OTHER", "x"), new Cookie(GuestCheckoutCookie.NAME, value)));
        assertThat(scope).matches("[0-9a-f]{64}").isEqualTo(GuestCheckoutCookie.hash(value)).doesNotContain(value);
        assertThat(GuestCheckoutCookie.hash("abc"))
                .isEqualTo("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

        for (var request : new MockHttpServletRequest[] {new MockHttpServletRequest(),
                request(new Cookie("OTHER", value)),
                request(new Cookie(GuestCheckoutCookie.NAME, "")),
                request(new Cookie(GuestCheckoutCookie.NAME, "   ")),
                request(new Cookie(GuestCheckoutCookie.NAME, "a")),
                request(new Cookie(GuestCheckoutCookie.NAME, "a".repeat(42))),
                request(new Cookie(GuestCheckoutCookie.NAME, "a".repeat(44))),
                request(new Cookie(GuestCheckoutCookie.NAME, "a".repeat(42) + "=")),
                request(new Cookie(GuestCheckoutCookie.NAME, value), new Cookie(GuestCheckoutCookie.NAME, value))}) {
            assertThatThrownBy(() -> secure.requireScope(request)).isInstanceOf(GuestCheckoutBindingException.class);
        }
        assertThat(secure.requireScope(request(new Cookie(GuestCheckoutCookie.NAME, "a".repeat(43))))).hasSize(64);
    }

    private static String bind(GuestCheckoutCookie cookie, MockHttpServletRequest request) {
        var response = new MockHttpServletResponse();
        cookie.bind(request, response);
        assertThat(response.getHeaders("Set-Cookie")).hasSize(1);
        return response.getHeader("Set-Cookie");
    }

    private static String value(String header) {
        return header.substring(header.indexOf('=') + 1, header.indexOf(';'));
    }

    private static MockHttpServletRequest request(Cookie... cookies) {
        var request = new MockHttpServletRequest();
        request.setCookies(cookies);
        return request;
    }
}
