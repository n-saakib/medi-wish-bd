package bd.mediwish.closure;

import bd.mediwish.auth.CurrentPasswordInvalidException;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** Ticket 46 U-B5: the two closure routes over a mocked service. */
class AccountClosureControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String CLOSURE = "/api/user/me/closure";
    private static final Instant AT = Instant.parse("2026-12-16T09:30:12.345678Z");
    private final UUID owner = UUID.randomUUID();
    private final AccountClosureService closures = mock(AccountClosureService.class);
    private CurrentUser principal;
    private MockMvc mvc;

    @BeforeEach
    void start() {
        principal = new CurrentUser(owner, UUID.randomUUID(),
                new UserProfile("synthetic", "01700000000", null, UserRole.CUSTOMER), Set.of(UserRole.CUSTOMER),
                Set.of("ROLE_CUSTOMER"));
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        mvc = WebTestFixtures.catalogMvc(new AccountClosureController(closures));
    }

    @AfterEach
    void stop() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void theRequestAnswersTheThreeKeyViewForThePrincipalAndPassesThePasswordUntrimmed() throws Exception {
        when(closures.request(principal, "  pass word  "))
                .thenReturn(new AccountClosureView(AccountState.CLOSURE_REQUESTED, AT, 2));

        JsonNode view = json(perform(withPassword("  pass word  ")), 200);

        assertThat(view.propertyNames()).containsExactly("state", "requestedAt", "openItems");
        assertThat(view.get("state").asString()).isEqualTo("CLOSURE_REQUESTED");
        assertThat(view.get("requestedAt").asString()).isEqualTo("2026-12-16T09:30:12.345678Z");
        assertThat(view.get("openItems").asInt()).isEqualTo(2);
    }

    @Test
    void theProgressReadAnswersNullTimeWhileActive() throws Exception {
        when(closures.status(owner)).thenReturn(new AccountClosureView(AccountState.ACTIVE, null, 0));

        JsonNode view = json(mvc.perform(get(CLOSURE)).andReturn().getResponse(), 200);

        assertThat(view.propertyNames()).containsExactly("state", "requestedAt", "openItems");
        assertThat(view.get("state").asString()).isEqualTo("ACTIVE");
        assertThat(view.get("requestedAt").isNull()).isTrue();
        assertThat(view.get("openItems").asInt()).isZero();
    }

    @Test
    void badBodiesAreRefusedBeforeTheService() throws Exception {
        for (String body : new String[]{"{}", "{\"currentPassword\":\"x\",\"extra\":1}", "{\"currentPassword\":1}",
                "{\"currentPassword\":null}", "{\"currentPassword\":\"\"}",
                "{\"currentPassword\":\"" + "x".repeat(129) + "\"}", "{\"currentPassword\":\"x\"", "",
                "[\"x\"]", "\"x\"", "null", "{\"currentPassword\":\"x\"}{}", "{'currentPassword':'x'}",
                "\u0000x"}) {
            envelope(body, perform(request().content(body)), 400, "INVALID_REQUEST");
        }
        envelope("text/plain", perform(post(CLOSURE).contentType(MediaType.TEXT_PLAIN)
                .content("{\"currentPassword\":\"x\"}")), 415, "INVALID_REQUEST");
        envelope("no content type", perform(post(CLOSURE).content("{\"currentPassword\":\"x\"}")), 415,
                "INVALID_REQUEST");
        verifyNoInteractions(closures);

        when(closures.request(any(), anyString()))
                .thenReturn(new AccountClosureView(AccountState.CLOSURE_REQUESTED, AT, 0));
        for (String password : new String[]{"x", "x".repeat(128)}) {
            json(password.length() + " characters", perform(withPassword(password)), 200);
            verify(closures).request(principal, password);
        }
    }

    @Test
    void serviceRefusalsKeepTheirStatusAndCode() throws Exception {
        when(closures.request(principal, "x")).thenThrow(new AccountClosingException());
        // Whitespace only is a password like any other here: the service counts it as a wrong one.
        when(closures.request(principal, "   ")).thenThrow(new CurrentPasswordInvalidException());

        envelope("closing account", perform(withPassword("x")), 409, "ACCOUNT_CLOSING");
        envelope("three spaces", perform(withPassword("   ")), 400, "CURRENT_PASSWORD_INVALID");
        verify(closures).request(principal, "   ");
    }

    private MockHttpServletRequestBuilder request() {
        return post(CLOSURE).contentType(MediaType.APPLICATION_JSON);
    }

    private MockHttpServletRequestBuilder withPassword(String password) throws Exception {
        return request().content(JSON.writeValueAsString(java.util.Map.of("currentPassword", password)));
    }

    private MockHttpServletResponse perform(MockHttpServletRequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn().getResponse();
    }

    private static JsonNode json(MockHttpServletResponse response, int status) throws Exception {
        return json("answer", response, status);
    }

    private static JsonNode json(String row, MockHttpServletResponse response, int status) throws Exception {
        assertThat(response.getStatus()).as(row).isEqualTo(status);
        assertThat(response.getHeader("Cache-Control")).as(row).isEqualTo("no-store");
        return JSON.readTree(response.getContentAsString());
    }

    private static void envelope(String row, MockHttpServletResponse response, int status, String code)
            throws Exception {
        JsonNode body = json(row, response, status);
        assertThat(Set.copyOf(body.propertyNames())).as(row).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(body.get("code").asString()).as(row).isEqualTo(code);
        assertThat(body.get("requestId").asString()).as(row).isNotBlank();
    }
}
