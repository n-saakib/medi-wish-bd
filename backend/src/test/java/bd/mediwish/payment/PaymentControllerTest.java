package bd.mediwish.payment;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.order.GuestCheckoutBindingException;
import bd.mediwish.order.GuestCheckoutCookie;
import bd.mediwish.order.OrderNotFoundException;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.WebTestFixtures;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.util.List;
import java.util.ResourceBundle;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** Ticket 27 U-B9: the two initiation routes over a mocked service: answers, error mapping and {@code no-store}. */
class PaymentControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String GUEST = "/api/checkout/guest-orders/payment-attempts";
    private static final String ACCOUNT = "/api/user/me/orders/payment-attempts";
    private static final String SCOPE = "synthetic-binding-hash";
    private static final String URL = "https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?Q=pay&SESSIONKEY=abc";
    private static final String KEY = "0b6f3c1e-5b8a-4c51-9a55-0d3e7f2c9b10";

    private final UUID owner = UUID.randomUUID();
    private final PaymentService payments = mock(PaymentService.class);
    private final GuestCheckoutCookie cookie = mock(GuestCheckoutCookie.class);
    private MockMvc mvc;

    @BeforeEach
    void start() {
        var principal = new CurrentUser(owner, UUID.randomUUID(),
                new UserProfile("synthetic", "01700000000", null, UserRole.DELIVERY_PERSON),
                Set.of(UserRole.DELIVERY_PERSON), Set.of("ROLE_DELIVERY_PERSON"));
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        when(cookie.requireScope(any())).thenAnswer(call -> {
            HttpServletRequest request = call.getArgument(0);
            if (request.getCookies() == null) throw mock(GuestCheckoutBindingException.class);
            return SCOPE;
        });
        mvc = WebTestFixtures.catalogMvc(new PaymentController(payments, cookie, JSON));
    }

    @AfterEach
    void stop() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void aNewAttemptAnswers201AReplay200AndOnlyOpenCarriesTheUrl() throws Exception {
        var amount = new BigDecimal("117.2");
        when(payments.startForGuest(eq(SCOPE), any())).thenReturn(new PaymentOutcome("OPEN", amount, URL, false),
                new PaymentOutcome("OPEN", amount, URL, true));
        when(payments.startForAccount(eq(owner), any())).thenReturn(new PaymentOutcome("VERIFYING", amount, null, false),
                new PaymentOutcome("VERIFYING", amount, null, true));

        JsonNode created = json(perform(guest(body())), 201);
        assertThat(created.toString()).isEqualTo("{\"attempt\":{\"state\":\"OPEN\",\"amount\":\"117.20\","
                + "\"currency\":\"BDT\",\"gatewayUrl\":\"" + URL + "\"},\"replayed\":false}");
        assertThat(json(perform(guest(body())), 200).get("replayed").booleanValue()).isTrue();
        assertThat(json(perform(account(body())), 201).toString()).isEqualTo("{\"attempt\":{\"state\":\"VERIFYING\","
                + "\"amount\":\"117.20\",\"currency\":\"BDT\"},\"replayed\":false}");
        assertThat(json(perform(account(body())), 200).get("replayed").booleanValue()).isTrue();

        verify(payments, times(2)).startForAccount(eq(owner), eq(new StartPayment("MW-7K3Q-92XD", UUID.fromString(KEY),
                new BigDecimal("117.20"))));
    }

    @Test
    void refusalsMapToTheirCodesAndMessages() throws Exception {
        var messages = ResourceBundle.getBundle("messages");
        when(payments.startForAccount(eq(owner), any())).thenThrow(new PaymentConflictException(),
                new PaymentInProgressException(), new PaymentChangedException(), new PaymentUnavailableException(),
                new OrderNotFoundException());
        for (Object[] row : new Object[][] {{409, "PAYMENT_CONFLICT"}, {409, "PAYMENT_IN_PROGRESS"},
                {409, "PAYMENT_CHANGED"}, {503, "PAYMENT_UNAVAILABLE"}, {404, "NOT_FOUND"}}) {
            String code = (String) row[1];
            envelope(perform(account(body())), (int) row[0], code, messages.getString("error." + code));
        }
        assertThat(messages.getString("error.PAYMENT_IN_PROGRESS")).isEqualTo(
                "A payment for this order is already in progress. Please don\u2019t pay again.");
        assertThat(messages.getString("error.PAYMENT_UNAVAILABLE")).isEqualTo(
                "Online payment isn\u2019t available right now. Your order is saved; try again shortly.");
    }

    @Test
    void badBodiesAMissingBindingAndOtherMediaAreRefusedBeforeTheService() throws Exception {
        for (String bad : new String[] {"", "{", "null", "[]", "{}", body().replace("}", ",\"extra\":1}"),
                body().replace("\"117.20\"", "\"117.2\""), body().replace("\"117.20\"", "117.20"),
                body().replace("\"117.20\"", "\"1e2\""), body().replace("\"117.20\"", "\"-1.00\""),
                body().replace("\"117.20\"", "\"123456789012.00\""), body().replace(KEY, "not-a-key"),
                body().replace("MW-7K3Q-92XD", "MW-7K3Q-92X"), body().replace("MW-7K3Q-92XD", "<script>"),
                "{\"trackingNumber\":\"MW-7K3Q-92XD\",\"attemptKey\":\"" + KEY + "\"}"}) {
            envelope(perform(guest(bad)), 400, "INVALID_REQUEST", null);
            envelope(perform(account(bad)), 400, "INVALID_REQUEST", null);
        }
        // The binding is checked before the body is read: no binding plus an unreadable body is still 403.
        for (String body : new String[] {body(), "", "{"}) {
            envelope(perform(post(GUEST).contentType(MediaType.APPLICATION_JSON).content(body)), 403, "ACCESS_DENIED",
                    null);
        }
        for (String path : new String[] {GUEST, ACCOUNT}) {
            var plain = perform(post(path).cookie(new Cookie("MW_GUEST_CHECKOUT", "x"))
                    .contentType(MediaType.TEXT_PLAIN).content(body()));
            assertThat(plain.getStatus()).isEqualTo(415);
        }
        verifyNoInteractions(payments);
    }

    @Test
    void aTrackingNumberIsNormalizedLikeTheLookup() throws Exception {
        when(payments.startForGuest(eq(SCOPE), any())).thenReturn(new PaymentOutcome("VERIFYING", BigDecimal.TEN, null, true));
        json(perform(guest(body().replace("MW-7K3Q-92XD", " mw-7k3q-92xd "))), 200);
        verify(payments).startForGuest(eq(SCOPE), eq(new StartPayment("MW-7K3Q-92XD", UUID.fromString(KEY),
                new BigDecimal("117.20"))));
    }

    private static String body() {
        return "{\"trackingNumber\":\"MW-7K3Q-92XD\",\"attemptKey\":\"" + KEY + "\",\"expectedAmount\":\"117.20\"}";
    }

    private static RequestBuilder guest(String body) {
        return post(GUEST).cookie(new Cookie("MW_GUEST_CHECKOUT", "synthetic"))
                .contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private static RequestBuilder account(String body) {
        return post(ACCOUNT).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private MockHttpServletResponse perform(RequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn().getResponse();
    }

    private static JsonNode json(MockHttpServletResponse response, int status) throws Exception {
        assertThat(response.getStatus()).isEqualTo(status);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(response.getHeader("Set-Cookie")).isNull();
        return JSON.readTree(response.getContentAsString());
    }

    private static void envelope(MockHttpServletResponse response, int status, String code, String message)
            throws Exception {
        JsonNode body = json(response, status);
        assertThat(Set.copyOf(body.propertyNames())).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(body.get("code").asString()).isEqualTo(code);
        if (message != null) assertThat(body.get("message").asString()).isEqualTo(message);
        assertThat(response.getContentAsString()).doesNotContain("MW-7K3Q-92XD", KEY, "117.20", "synthetic failure");
    }
}
