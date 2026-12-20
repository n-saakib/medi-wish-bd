package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationFailedException;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.auth.RecoveryCommandConflictException;
import bd.mediwish.auth.TooManyAttemptsException;
import bd.mediwish.settings.StoreSettingsService;
import bd.mediwish.testsupport.TestAuthSettings;
import bd.mediwish.user.AccountClosingException;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.WebTestFixtures;
import jakarta.servlet.http.Cookie;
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
import java.security.SecureRandom;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.ResourceBundle;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Ticket 25 U-B20 and U-B21: the four checkout routes over a mocked service (contract 4.1 to 4.4); Ticket 32 U1: the
 * {@code passwordEmail} flag, the options read and the guest password email command (plan D5, D6, D10).
 */
class CheckoutControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String BINDING = "AbC_-0123456789abcdefghijklmnopqrstuvwxyzAB";
    private static final PlacementOutcome.OrderSummary ORDER = new PlacementOutcome.OrderSummary("MW-7K3Q-92XD",
            "PLACED", "COD", Instant.parse("2026-12-06T09:15:30.123456Z"), new BigDecimal("189.00"), new BigDecimal("6.00"),
            new BigDecimal("17.25"), new BigDecimal("206.25"));
    private final UUID owner = UUID.randomUUID();
    private final CheckoutService checkout = mock(CheckoutService.class);
    private final StoreSettingsService settings = mock(StoreSettingsService.class);
    private final GuestPasswordEmailService passwordEmail = mock(GuestPasswordEmailService.class);
    private MockMvc mvc;

    @BeforeEach
    void start() {
        var principal = new CurrentUser(owner, UUID.randomUUID(),
                new UserProfile("synthetic", "01700000000", null, UserRole.MODERATOR), Set.of(UserRole.MODERATOR),
                Set.of("ROLE_MODERATOR"));
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        mvc = WebTestFixtures.catalogMvc(new CheckoutController(checkout, new DeliveryFee("17.25"),
                new GuestCheckoutCookie(TestAuthSettings.properties(true), new SecureRandom()), settings, passwordEmail,
                JSON));
    }

    @AfterEach
    void stop() {
        SecurityContextHolder.clearContext();
    }

    // U-B20
    @Test
    void newOrdersAnswer201ReplaysAnswer200AndOnlyANewGuestOrderShowsThePassword() throws Exception {
        when(checkout.placeForGuest(eq(GuestCheckoutCookie.hash(BINDING)), any()))
                .thenReturn(PlacementOutcome.createdForGuest(ORDER, "H4F7-PQ2M-X9QZ", true),
                        PlacementOutcome.replayed(ORDER), PlacementOutcome.createdForGuest(ORDER, "H4F7-PQ2M-X9QZ", false));
        when(checkout.placeForAccount(eq(owner), any()))
                .thenReturn(PlacementOutcome.created(ORDER), PlacementOutcome.replayed(ORDER));

        JsonNode created = json(perform(guest(body())), 201, false);
        assertThat(created.propertyNames()).containsExactly("order", "replayed", "guestPassword", "passwordEmail");
        assertThat(created.get("order").toString()).isEqualTo("{\"trackingNumber\":\"MW-7K3Q-92XD\",\"status\":\"PLACED\","
                + "\"paymentMethod\":\"COD\",\"placedAt\":\"2026-12-06T09:15:30.123456Z\",\"summary\":{\"items\":\"189.00\","
                + "\"saving\":\"6.00\",\"deliveryFee\":\"17.25\",\"total\":\"206.25\"}}");
        assertThat(created.get("replayed").booleanValue()).isFalse();
        assertThat(created.get("guestPassword").asString()).isEqualTo("H4F7-PQ2M-X9QZ");
        assertThat(created.get("passwordEmail").isBoolean()).isTrue();
        assertThat(created.get("passwordEmail").booleanValue()).isTrue();
        JsonNode guestReplay = json(perform(guest(body())), 200, false);
        assertThat(guestReplay.propertyNames()).containsExactly("order", "replayed");
        assertThat(guestReplay.get("replayed").booleanValue()).isTrue();
        assertThat(json(perform(guest(body())), 201, false).get("passwordEmail").booleanValue()).isFalse();

        JsonNode account = json(perform(account(body())), 201, false);
        assertThat(account.propertyNames()).containsExactly("order", "replayed");
        assertThat(account.get("order")).isEqualTo(created.get("order"));
        assertThat(json(perform(account(body())), 200, false).get("replayed").booleanValue()).isTrue();
    }

    // Ticket 38 U-B9 (D18): a replay reports the Order as stored now, not as placed.
    @Test
    void aReplayAnswersTheStoredStatusAndPaymentMethod() throws Exception {
        var cancelled = new PlacementOutcome.OrderSummary(ORDER.trackingNumber(), "CANCELLED", "COD", ORDER.placedAt(),
                ORDER.items(), ORDER.saving(), ORDER.deliveryFee(), ORDER.total());
        when(checkout.placeForAccount(eq(owner), any())).thenReturn(PlacementOutcome.replayed(cancelled));
        JsonNode replay = json(perform(account(body())), 200, false);
        assertThat(replay.get("replayed").booleanValue()).isTrue();
        assertThat(replay.get("order").get("status").asString()).isEqualTo("CANCELLED");
        assertThat(replay.get("order").get("paymentMethod").asString()).isEqualTo("COD");
    }

    @Test
    void theFeeReadAndTheBindingAnswerAsSpecified() throws Exception {
        JsonNode fee = json(perform(get("/api/checkout/delivery-fee")), 200, false);
        assertThat(fee.toString()).isEqualTo("{\"deliveryFee\":\"17.25\"}");

        var binding = perform(post("/api/checkout/guest-binding"));
        assertThat(binding.getStatus()).isEqualTo(204);
        assertThat(binding.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(binding.getHeaders("Set-Cookie")).singleElement().asString()
                .startsWith("MW_GUEST_CHECKOUT=").contains("HttpOnly", "Path=/api/checkout");
        assertThat(binding.getContentAsString()).isEmpty();
        verifyNoInteractions(checkout);
    }

    @Test
    void badBodiesAndAMissingBindingAreRefusedBeforeTheService() throws Exception {
        for (String body : new String[] {"", "{", "null", "[]", "{}", body().replace("\"COD\"", "\"ONLINE\""),
                body().replace("}", ",\"price\":\"1.00\"}")}) {
            envelope(perform(guest(body)), 400, "INVALID_REQUEST", null);
            envelope(perform(account(body)), 400, "INVALID_REQUEST", null);
        }
        envelope(perform(post("/api/checkout/guest-orders").contentType(MediaType.APPLICATION_JSON).content(body())),
                403, "ACCESS_DENIED", null);
        envelope(perform(post("/api/checkout/guest-orders").cookie(new Cookie(GuestCheckoutCookie.NAME, BINDING),
                new Cookie(GuestCheckoutCookie.NAME, BINDING)).contentType(MediaType.APPLICATION_JSON).content(body())),
                403, "ACCESS_DENIED", null);
        // The binding is checked before the body is read: no binding plus an unreadable body is still 403.
        for (String unreadable : new String[] {"", "{"}) {
            envelope(perform(post("/api/checkout/guest-orders").contentType(MediaType.APPLICATION_JSON)
                    .content(unreadable)), 403, "ACCESS_DENIED", null);
        }
        var plain = perform(post("/api/user/me/orders").contentType(MediaType.TEXT_PLAIN).content(body()));
        assertThat(plain.getStatus()).isEqualTo(415);
        verifyNoInteractions(checkout);
    }

    // U-B21
    @Test
    void theNewRefusalsMapToTheirCodesAndOnlyTheConflictAddsTheTrackingNumber() throws Exception {
        var messages = ResourceBundle.getBundle("messages", Locale.ROOT);
        when(checkout.placeForAccount(eq(owner), any())).thenThrow(new CheckoutChangedException(),
                new PlacementConflictException("MW-7K3Q-92XD"), new AccountClosingException());

        envelope(perform(account(body())), 409, "CHECKOUT_CHANGED", "Your cart changed: a price, offer or Product is "
                + "different now. Review the total and place your order again.");
        JsonNode conflict = json(perform(account(body())), 409, false);
        assertThat(conflict.propertyNames()).containsExactly("code", "message", "requestId", "trackingNumber");
        assertThat(conflict.get("code").asString()).isEqualTo("PLACEMENT_CONFLICT");
        assertThat(conflict.get("message").asString())
                .isEqualTo("This order request was already used with different details.");
        assertThat(conflict.get("trackingNumber").asString()).isEqualTo("MW-7K3Q-92XD");
        envelope(perform(account(body())), 409, "ACCOUNT_CLOSING", messages.getString("error.ACCOUNT_CLOSING"));
        assertThat(messages.getString("error.PLACEMENT_CONFLICT"))
                .isEqualTo("This order request was already used with different details.");
    }

    // Ticket 32 U1 (D5a)
    @Test
    void theOptionsReadAnswersTheCurrentSetting() throws Exception {
        when(settings.guestPasswordEmailEnabled()).thenReturn(false, true);
        assertThat(json(perform(get("/api/checkout/options")), 200, false).toString())
                .isEqualTo("{\"passwordEmail\":false}");
        assertThat(json(perform(get("/api/checkout/options")), 200, false).toString())
                .isEqualTo("{\"passwordEmail\":true}");
        verifyNoInteractions(checkout, passwordEmail);
    }

    // Ticket 32 U1 (D6, D7, D10)
    @Test
    void thePasswordEmailCommandNeedsTheBindingTakesNoAddressAndAnswersTheOutcome() throws Exception {
        var commandId = UUID.fromString("0b7d4c1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e");
        when(passwordEmail.send(eq(GuestCheckoutCookie.hash(BINDING)), any(), any()))
                .thenReturn(new GuestPasswordEmailService.Result(commandId, "SENT", false),
                        new GuestPasswordEmailService.Result(commandId, "UNKNOWN", true))
                .thenThrow(new PasswordEmailUnavailableException(), new AuthenticationFailedException(),
                        new TooManyAttemptsException(), new RecoveryCommandConflictException());

        JsonNode sent = json(perform(send(sendBody())), 200, false);
        assertThat(sent.toString()).isEqualTo("{\"commandId\":\"0b7d4c1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e\","
                + "\"outcome\":\"SENT\",\"replayed\":false}");
        var captured = org.mockito.ArgumentCaptor.forClass(GuestPasswordEmailRequests.Send.class);
        org.mockito.Mockito.verify(passwordEmail).send(eq(GuestCheckoutCookie.hash(BINDING)), captured.capture(),
                eq("127.0.0.1"));
        assertThat(captured.getValue()).isEqualTo(new GuestPasswordEmailRequests.Send(commandId, "MW-7K3Q-92XD",
                "Q7NB3XKF8MPA"));
        assertThat(json(perform(send(sendBody())), 200, false).toString()).isEqualTo("{\"commandId\":"
                + "\"0b7d4c1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e\",\"outcome\":\"UNKNOWN\",\"replayed\":true}");
        var messages = ResourceBundle.getBundle("messages", Locale.ROOT);
        envelope(perform(send(sendBody())), 409, "PASSWORD_EMAIL_UNAVAILABLE",
                messages.getString("error.PASSWORD_EMAIL_UNAVAILABLE"));
        envelope(perform(send(sendBody())), 401, "AUTHENTICATION_FAILED", null);
        envelope(perform(send(sendBody())), 429, "TOO_MANY_ATTEMPTS", null);
        envelope(perform(send(sendBody())), 409, "ID_CONFLICT", null);

        org.mockito.Mockito.clearInvocations(passwordEmail);
        for (String bad : new String[] {"", "{", "{}", sendBody().replace("}", ",\"email\":\"a@example.com\"}"),
                sendBody().replace("}", ",\"to\":\"a@example.com\"}"), sendBody().replace("0b7d4c1e-", "x")}) {
            envelope(perform(send(bad)), 400, "INVALID_REQUEST", null);
        }
        // The binding is checked before the body is read.
        for (String any : new String[] {sendBody(), "", "{"}) {
            envelope(perform(post("/api/checkout/guest-orders/password-email").contentType(MediaType.APPLICATION_JSON)
                    .content(any)), 403, "ACCESS_DENIED", null);
        }
        assertThat(perform(post("/api/checkout/guest-orders/password-email")
                .cookie(new Cookie(GuestCheckoutCookie.NAME, BINDING)).contentType(MediaType.TEXT_PLAIN)
                .content(sendBody())).getStatus()).isEqualTo(415);
        verifyNoInteractions(passwordEmail, checkout);
    }

    private static String sendBody() {
        return "{\"commandId\":\"0b7d4c1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e\",\"trackingNumber\":\"MW-7K3Q-92XD\","
                + "\"password\":\"Q7NB-3XKF-8MPA\"}";
    }

    private static RequestBuilder send(String body) {
        return post("/api/checkout/guest-orders/password-email").cookie(new Cookie(GuestCheckoutCookie.NAME, BINDING))
                .contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private static String body() {
        return "{\"placementId\":\"6f1c2d1e-5b8a-4c51-9a55-0d3e7f2c9b10\",\"paymentMethod\":\"COD\","
                + "\"lines\":[{\"productId\":\"0d7f6a1e-1b2c-4d3e-8f40-5a6b7c8d9ea1\",\"quantity\":2}],"
                + "\"address\":{\"recipientName\":\"Rahim Uddin\",\"mobile\":\"01712345678\","
                + "\"addressLine\":\"House 12\",\"city\":\"Dhaka\"},\"expectedTotal\":\"206.25\"}";
    }

    private static RequestBuilder guest(String body) {
        return post("/api/checkout/guest-orders").cookie(new Cookie(GuestCheckoutCookie.NAME, BINDING))
                .contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private static RequestBuilder account(String body) {
        return post("/api/user/me/orders").contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private MockHttpServletResponse perform(RequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn().getResponse();
    }

    private static JsonNode json(MockHttpServletResponse response, int status, boolean cookie) throws Exception {
        assertThat(response.getStatus()).isEqualTo(status);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        if (!cookie) assertThat(response.getHeader("Set-Cookie")).isNull();
        return JSON.readTree(response.getContentAsString());
    }

    private static void envelope(MockHttpServletResponse response, int status, String code, String message)
            throws Exception {
        JsonNode body = json(response, status, false);
        assertThat(Set.copyOf(body.propertyNames())).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(body.get("code").asString()).isEqualTo(code);
        if (message != null) assertThat(body.get("message").asString()).isEqualTo(message);
    }
}
