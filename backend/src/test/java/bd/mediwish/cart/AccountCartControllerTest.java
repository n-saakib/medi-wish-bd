package bd.mediwish.cart;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.catalog.CatalogNotFoundException;
import bd.mediwish.catalog.PublicCartQuote;
import bd.mediwish.catalog.PublicCartQuoteFixtures;
import bd.mediwish.catalog.PublicCartRequests.Line;
import bd.mediwish.user.AccountClosingException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.WebTestFixtures;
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

import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/** Ticket 24 U-B26 and U-B27: the five account cart routes over a mocked service. */
class AccountCartControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String CART = "/api/user/me/cart";
    private final UUID owner = UUID.randomUUID();
    private final UUID a = UUID.fromString("4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a11");
    private final UUID b = UUID.fromString("9a2e1d7c-1b2c-4d3e-8f40-5a6b7c8d9e0f");
    private final AccountCartService carts = mock(AccountCartService.class);
    private final PublicCartQuote quote = PublicCartQuoteFixtures.sample(a, b, LocalDate.of(2026, 12, 5));
    private MockMvc mvc;

    @BeforeEach
    void start() {
        var principal = new CurrentUser(owner, UUID.randomUUID(),
                new UserProfile("synthetic", "01700000000", null, UserRole.CUSTOMER), Set.of(UserRole.CUSTOMER),
                Set.of("ROLE_CUSTOMER"));
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        mvc = WebTestFixtures.catalogMvc(new AccountCartController(carts));
    }

    @AfterEach
    void stop() {
        SecurityContextHolder.clearContext();
    }

    // U-B26
    @Test
    void everyRouteAnswersTheSection42ShapeForThePrincipalAfterItsWrite() throws Exception {
        var seen = List.of(new AccountCartViews.SeenPrice(a, "30.00"));
        when(carts.read(owner, null)).thenReturn(
                new AccountCartViews.AccountCartResponse(quote, seen, AccountState.CLOSURE_REQUESTED, null));

        JsonNode read = json(perform(get(CART)), 200);
        assertThat(read.propertyNames()).containsExactly("cart", "seenPrices", "accountState", "merge");
        assertThat(read.get("accountState").asString()).isEqualTo("CLOSURE_REQUESTED");
        assertThat(read.get("cart")).isEqualTo(JSON.valueToTree(quote));
        assertThat(read.get("cart").get("lines").get(1).get("product").isNull()).isTrue();
        assertThat(read.get("seenPrices").toString())
                .isEqualTo("[{\"productId\":\"" + a + "\",\"price\":\"30.00\"}]");
        assertThat(read.get("merge").isNull()).isTrue();

        assertThat(json(perform(put(CART + "/lines/" + a.toString().toUpperCase(Locale.ROOT))
                .contentType(MediaType.APPLICATION_JSON).content("{\"quantity\":5}")), 200)).isEqualTo(read);
        assertThat(json(perform(delete(CART + "/lines/" + b)), 200)).isEqualTo(read);
        assertThat(json(perform(put(CART + "/seen-prices").contentType(MediaType.APPLICATION_JSON)
                .content("{\"seenPrices\":[{\"productId\":\"" + a + "\",\"price\":\"0.01\"}]}")), 200)).isEqualTo(read);
        var order = inOrder(carts);
        order.verify(carts).read(owner, null);
        order.verify(carts).setQuantity(owner, a, 5);
        order.verify(carts).read(owner, null);
        order.verify(carts).remove(owner, b);
        order.verify(carts).read(owner, null);
        order.verify(carts).markPricesSeen(owner);
        order.verify(carts).read(owner, null);

        UUID mergeId = UUID.fromString("00000000-0000-4000-8000-0000000000AB");
        var outcome = new AccountCartViews.MergeOutcome(mergeId, false, List.of(a), List.of(a),
                List.of(new AccountCartViews.NotMergedView(b, CartMerge.Reason.UNAVAILABLE)));
        when(carts.merge(owner, mergeId, List.of(new Line(a, 2), new Line(b, 1)))).thenReturn(outcome);
        when(carts.read(owner, outcome)).thenReturn(
                new AccountCartViews.AccountCartResponse(quote, seen, AccountState.ACTIVE, outcome));
        JsonNode merged = json(perform(post(CART + "/merges").contentType(MediaType.APPLICATION_JSON)
                .content("{\"mergeId\":\"" + mergeId.toString().toUpperCase(Locale.ROOT) + "\",\"lines\":[{\"productId\":\""
                        + a + "\",\"quantity\":2},{\"productId\":\"" + b + "\",\"quantity\":1}]}")), 200);
        assertThat(merged.get("merge").toString()).isEqualTo("{\"mergeId\":\"00000000-0000-4000-8000-0000000000ab\","
                + "\"replayed\":false,\"merged\":[\"" + a + "\"],\"capped\":[\"" + a + "\"],\"notMerged\":[{\"productId\":\""
                + b + "\",\"reason\":\"UNAVAILABLE\"}]}");
        var mergeOrder = inOrder(carts);
        mergeOrder.verify(carts).merge(owner, mergeId, List.of(new Line(a, 2), new Line(b, 1)));
        mergeOrder.verify(carts).read(owner, outcome);
    }

    // U-B27, U-B13: the parser tests own the body rules; here each route is shown to use its parser.
    @Test
    void badPathIdsAndBodiesAreRefusedBeforeTheService() throws Exception {
        for (String id : new String[]{"word", "4c1f6f1e-6f3c-4a9e-9d62", "{" + a + "}", a + "0",
                a.toString().replace("-", "")}) {
            invalid("PUT " + id, perform(put(CART + "/lines/{id}", id).contentType(MediaType.APPLICATION_JSON)
                    .content("{\"quantity\":1}")));
            invalid("DELETE " + id, perform(delete(CART + "/lines/{id}", id)));
        }
        for (String body : new String[]{"", "{", "{\"quantity\":0}"}) {
            invalid("PUT line " + body, perform(put(CART + "/lines/" + a).contentType(MediaType.APPLICATION_JSON)
                    .content(body)));
        }
        for (String body : new String[]{"{}", "{\"mergeId\":\"" + b + "\",\"lines\":[{\"productId\":\"" + a
                + "\",\"quantity\":1}],\"userId\":\"" + b + "\"}"}) {
            invalid("merge " + body, perform(post(CART + "/merges").contentType(MediaType.APPLICATION_JSON)
                    .content(body)));
        }
        Map<String, RequestBuilder> wrongTypes = Map.of(
                "PUT line as text", put(CART + "/lines/" + a).contentType(MediaType.TEXT_PLAIN)
                        .content("{\"quantity\":1}"),
                "merge as a form", post(CART + "/merges").contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .content("mergeId=x"));
        for (var wrong : wrongTypes.entrySet()) {
            var response = perform(wrong.getValue());
            assertThat(response.getStatus()).as(wrong.getKey()).isEqualTo(415);
            assertThat(JSON.readTree(response.getContentAsString()).get("code").asString()).as(wrong.getKey())
                    .isEqualTo("INVALID_REQUEST");
        }
        verifyNoInteractions(carts);
    }

    @Test
    void domainRefusalsUseTheBoundedEnvelopeAndMessageText() throws Exception {
        UUID c = UUID.randomUUID();
        doThrow(new CatalogNotFoundException()).when(carts).setQuantity(eq(owner), eq(a), anyInt());
        doThrow(new CartFullException()).when(carts).setQuantity(eq(owner), eq(b), anyInt());
        doThrow(new AccountClosingException()).when(carts).setQuantity(eq(owner), eq(c), anyInt());
        doThrow(new AccountClosingException()).when(carts).markPricesSeen(owner);
        when(carts.merge(eq(owner), any(), any())).thenThrow(new AccountClosingException());
        var messages = ResourceBundle.getBundle("messages", Locale.ROOT);

        envelope("unknown Product", perform(put(CART + "/lines/" + a).contentType(MediaType.APPLICATION_JSON).content("{\"quantity\":1}")),
                404, "NOT_FOUND", messages.getString("error.NOT_FOUND"));
        envelope("full cart", perform(put(CART + "/lines/" + b).contentType(MediaType.APPLICATION_JSON).content("{\"quantity\":1}")),
                409, "CART_FULL", "Your cart can have up to 50 different Products.");
        envelope("closing, set", perform(put(CART + "/lines/" + c).contentType(MediaType.APPLICATION_JSON).content("{\"quantity\":1}")),
                409, "ACCOUNT_CLOSING", messages.getString("error.ACCOUNT_CLOSING"));
        envelope("closing, seen prices", perform(put(CART + "/seen-prices")), 409, "ACCOUNT_CLOSING", messages.getString("error.ACCOUNT_CLOSING"));
        envelope("closing, merge", perform(post(CART + "/merges").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mergeId\":\"" + b + "\",\"lines\":[{\"productId\":\"" + a + "\",\"quantity\":1}]}")),
                409, "ACCOUNT_CLOSING", messages.getString("error.ACCOUNT_CLOSING"));
        assertThat(messages.getString("error.CART_FULL")).isEqualTo("Your cart can have up to 50 different Products.");
    }

    private MockHttpServletResponse perform(RequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn().getResponse();
    }

    private static JsonNode json(MockHttpServletResponse response, int status) throws Exception {
        return json("answer", response, status);
    }

    private static JsonNode json(String row, MockHttpServletResponse response, int status) throws Exception {
        assertThat(response.getStatus()).as(row).isEqualTo(status);
        assertThat(response.getHeader("Cache-Control")).as(row).isEqualTo("no-store");
        assertThat(response.getHeader("Set-Cookie")).as(row).isNull();
        return JSON.readTree(response.getContentAsString());
    }

    private static void invalid(String row, MockHttpServletResponse response) throws Exception {
        envelope(row, response, 400, "INVALID_REQUEST", null);
    }

    private static void envelope(String row, MockHttpServletResponse response, int status, String code,
                                 String message) throws Exception {
        JsonNode body = json(row, response, status);
        assertThat(Set.copyOf(body.propertyNames())).as(row).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(body.get("code").asString()).as(row).isEqualTo(code);
        if (message != null) assertThat(body.get("message").asString()).as(row).isEqualTo(message);
        assertThat(body.get("requestId").asString()).as(row).isNotBlank();
    }
}
