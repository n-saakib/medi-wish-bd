package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationFailedException;
import bd.mediwish.auth.TooManyAttemptsException;
import bd.mediwish.web.WebTestFixtures;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Ticket 30 U-B6: the three guest Order routes over a mocked service (contract 4.1 to 4.4). Ticket 35 U-B6: the guest
 * refund request (A1, A2, A4): the cookie and its grant before the body, the body before the service.
 */
class GuestOrderControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String LOOKUP = "/api/guest-orders/lookup";
    private static final String CURRENT = "/api/guest-orders/current";
    private static final String BODY = "{\"trackingNumber\":\"mw-7k3q-92xd \",\"password\":\"h4f7pq2mx9qz\"}";
    private final GuestOrderService service = mock(GuestOrderService.class);
    private final GuestOrderAccess access = new GuestOrderAccess(GuestOrderAccessTest.properties(true),
            new GuestLookupLimiterTest.MutableClock(Instant.now()), Duration.ofMinutes(30));
    private final RefundService refunds = mock(RefundService.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new GuestOrderController(service, access, refunds, JSON));

    // U-B6
    @Test
    void aSuccessfulLookupAnswers204WithTheAccessCookieAndPassesTheRemoteAddress() throws Exception {
        when(service.lookup(any(), eq("192.0.2.10"))).thenReturn("synthetic.token.value");
        var response = perform(lookup(BODY).with(request -> {
            request.setRemoteAddr("192.0.2.10");
            return request;
        }));
        assertThat(response.getStatus()).isEqualTo(204);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(response.getContentAsString()).isEmpty();
        assertThat(response.getHeaders("Set-Cookie")).singleElement().asString()
                .startsWith("MW_GUEST_ORDER=synthetic.token.value;")
                .contains("Path=/api/guest-orders", "HttpOnly", "SameSite=Strict", "Secure").doesNotContain("Max-Age");
        verify(service).lookup(new GuestOrderRequests.Lookup("MW-7K3Q-92XD", "H4F7PQ2MX9QZ"), "192.0.2.10");
    }

    @Test
    void refusedLookupsMapToTheirEnvelopesWithoutACookie() throws Exception {
        when(service.lookup(any(), any())).thenThrow(new AuthenticationFailedException(),
                new TooManyAttemptsException());
        envelope(perform(lookup(BODY)), 401, "AUTHENTICATION_FAILED");
        envelope(perform(lookup(BODY)), 429, "TOO_MANY_ATTEMPTS");
    }

    @Test
    void aNonJsonOrBadBodyIsRefusedBeforeTheService() throws Exception {
        var plain = perform(post(LOOKUP).contentType(MediaType.TEXT_PLAIN).content(BODY));
        envelope(plain, 415, "INVALID_REQUEST");
        envelope(perform(post(LOOKUP).content(BODY)), 415, "INVALID_REQUEST");
        for (String bad : new String[] {"", "{", "[]", "{}", BODY.replace("}", ",\"placementId\":\"x\"}")}) {
            envelope(perform(lookup(bad)), 400, "INVALID_REQUEST");
        }
        verifyNoInteractions(service);
    }

    @Test
    void theCurrentOrderNeedsExactlyOneAccessCookie() throws Exception {
        var tracked = new OrderHistoryViews.TrackedOrder("MW-7K3Q-92XD", "PLACED", "SELF_SERVICE", "COD",
                "2026-12-08T09:41:12.123456Z", List.of(OrderHistoryViews.OrderLine.of("Napa 500 mg", "Strip of 10", 2, 3,
                new BigDecimal("12.00"), new BigDecimal("24.00"))), OrderHistoryViews.Summary.of(
                new BigDecimal("24.00"), new BigDecimal("0.00"), new BigDecimal("17.25"), new BigDecimal("41.25"),
                new BigDecimal("53.25")),
                new OrderHistoryViews.Delivery("Test Guest", "01711111111", "House 1, Road 2", "Dhaka"),
                OrderHistoryViews.CustomerPayment.NONE);
        when(service.current("one.token.value")).thenReturn(tracked);

        envelope(perform(get(CURRENT)), 401, "AUTHENTICATION_REQUIRED");
        envelope(perform(get(CURRENT).cookie(new Cookie("MW_GUEST_ORDER", "one.token.value"),
                new Cookie("MW_GUEST_ORDER", "one.token.value"))), 401, "AUTHENTICATION_REQUIRED");
        envelope(perform(get(CURRENT).cookie(new Cookie("MW_GUEST_CHECKOUT", "one.token.value"))), 401,
                "AUTHENTICATION_REQUIRED");
        verifyNoInteractions(service);

        var found = perform(get(CURRENT).cookie(new Cookie("MW_GUEST_ORDER", "one.token.value")));
        assertThat(found.getStatus()).isEqualTo(200);
        assertThat(found.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(found.getHeader("Set-Cookie")).isNull();
        assertThat(found.getContentAsString()).isEqualTo("{\"trackingNumber\":\"MW-7K3Q-92XD\",\"status\":\"PLACED\","
                + "\"cancellation\":\"SELF_SERVICE\",\"paymentMethod\":\"COD\","
                + "\"placedAt\":\"2026-12-08T09:41:12.123456Z\",\"lines\":[{\"name\":"
                + "\"Napa 500 mg\",\"saleUnit\":\"Strip of 10\",\"quantity\":2,\"originalQuantity\":3,\"unitPrice\":\"12.00\","
                + "\"lineTotal\":\"24.00\"}],\"summary\":{\"items\":\"24.00\",\"saving\":\"0.00\","
                + "\"deliveryFee\":\"17.25\",\"total\":\"41.25\",\"originalTotal\":\"53.25\"},\"delivery\":{\"recipientName\":\"Test Guest\",\"mobile\":\"01711111111\","
                + "\"addressLine\":\"House 1, Road 2\",\"city\":\"Dhaka\"},\"payment\":{\"paid\":null,\"refunded\":\"0.00\","
                + "\"canRequestRefund\":false,\"refund\":null}}");
    }

    // Ticket 35 U-B6 (A1, A4): the grant is verified before the body is read; the stripped reason is passed on
    @Test
    void aGuestRefundRequestNeedsAValidAccessCookieBeforeItsBody() throws Exception {
        String refund = CURRENT + "/refund-request";
        UUID orderId = UUID.randomUUID();
        String token = access.issue(orderId, 2);
        var grant = new GuestOrderAccess.Grant(orderId, 2);
        var tracked = new OrderHistoryViews.TrackedOrder("MW-7K3Q-92XD", "DELIVERED", "NONE", "COD",
                "2026-12-08T09:41:12.123456Z", List.of(), new OrderHistoryViews.Summary("24.00", "0.00", "17.25",
                "41.25", "41.25"), new OrderHistoryViews.Delivery("Test Guest", "01711111111", "House 1", "Dhaka"),
                new OrderHistoryViews.CustomerPayment("41.25", "0.00", false, null));
        when(refunds.submitGuest(grant, "Wrong strip")).thenReturn(tracked);

        // No cookie, two cookies or a bad token: 401 even with a bad body.
        envelope(perform(post(refund).contentType(MediaType.APPLICATION_JSON).content("{}")), 401,
                "AUTHENTICATION_REQUIRED");
        envelope(perform(post(refund).contentType(MediaType.APPLICATION_JSON).content("{}").cookie(
                new Cookie("MW_GUEST_ORDER", token), new Cookie("MW_GUEST_ORDER", token))), 401,
                "AUTHENTICATION_REQUIRED");
        envelope(perform(post(refund).contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"x\"}")
                .cookie(new Cookie("MW_GUEST_ORDER", "forged.token.value"))), 401, "AUTHENTICATION_REQUIRED");
        for (String bad : new String[] {"", "{", "{}", "[]", "{\"reason\":\" \"}", "{\"reason\":\"x\",\"amount\":\"1\"}",
                "{\"reason\":\"" + "n".repeat(501) + "\"}"}) {
            envelope(perform(post(refund).contentType(MediaType.APPLICATION_JSON).content(bad)
                    .cookie(new Cookie("MW_GUEST_ORDER", token))), 400, "INVALID_REQUEST");
        }
        envelope(perform(post(refund).contentType(MediaType.TEXT_PLAIN).content("{\"reason\":\"x\"}")
                .cookie(new Cookie("MW_GUEST_ORDER", token))), 415, "INVALID_REQUEST");
        verifyNoInteractions(refunds, service);

        var answered = perform(post(refund).contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\" Wrong strip\\n\"}").cookie(new Cookie("MW_GUEST_ORDER", token)));
        assertThat(answered.getStatus()).isEqualTo(200);
        assertThat(answered.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(answered.getHeader("Set-Cookie")).isNull();
        assertThat(JSON.readTree(answered.getContentAsString()).get("payment").get("paid").asString())
                .isEqualTo("41.25");
        verify(refunds).submitGuest(grant, "Wrong strip");

        when(refunds.submitGuest(grant, "Secret reason")).thenThrow(new bd.mediwish.auth.AuthenticationRequiredException());
        envelope(perform(post(refund).contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"Secret reason\"}")
                .cookie(new Cookie("MW_GUEST_ORDER", token))), 401, "AUTHENTICATION_REQUIRED");
    }

    @Test
    void endingAccessAnswers204AndClearsTheCookie() throws Exception {
        var ended = perform(delete(CURRENT).cookie(new Cookie("MW_GUEST_ORDER", "one.token.value")));
        assertThat(ended.getStatus()).isEqualTo(204);
        assertThat(ended.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(ended.getHeaders("Set-Cookie")).singleElement().asString().startsWith("MW_GUEST_ORDER=;")
                .contains("Max-Age=0", "Path=/api/guest-orders", "HttpOnly", "SameSite=Strict");
        verifyNoInteractions(service);
    }

    private static org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder lookup(String body) {
        return post(LOOKUP).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private MockHttpServletResponse perform(RequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn().getResponse();
    }

    private static void envelope(MockHttpServletResponse response, int status, String code) throws Exception {
        assertThat(response.getStatus()).isEqualTo(status);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(response.getHeader("Set-Cookie")).isNull();
        JsonNode body = JSON.readTree(response.getContentAsString());
        assertThat(Set.copyOf(body.propertyNames())).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(body.get("code").asString()).isEqualTo(code);
    }
}
