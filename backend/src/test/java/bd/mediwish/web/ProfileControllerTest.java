package bd.mediwish.web;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.*;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.time.LocalDate;
import java.util.Set;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Strict profile wire types and owner identity through the actual MVC adapter. */
class ProfileControllerTest {
    private static final String VALID =
            "{\"fullName\":null,\"email\":null,\"mobile\":\"01700000000\",\"dateOfBirth\":null,\"version\":0}";
    private final UUID owner = UUID.randomUUID();
    private final UUID session = UUID.randomUUID();
    private final ProfileService profiles = mock(ProfileService.class);
    private MockMvc mvc;

    @BeforeEach
    void start() {
        var principal = new CurrentUser(owner, session,
                new UserProfile("demo.user", "01700000000", null, UserRole.CUSTOMER),
                Set.of(UserRole.CUSTOMER), Set.of("ROLE_CUSTOMER"));
        SecurityContextHolder.getContext().setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated(principal, null, java.util.List.of()));
        mvc = MockMvcBuilders.standaloneSetup(new ProfileController(profiles))
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .setControllerAdvice(new ApiExceptionHandler(WebTestFixtures.apiErrors()),
                        new ProfileRequestAdvice(WebTestFixtures.apiErrors()))
                .addFilters(new RequestCorrelationFilter()).build();
    }

    @AfterEach
    void close() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void acceptsTheFiveRequiredTypedEditFieldsAndUsesTheCaller() throws Exception {
        mvc.perform(put("/api/user/me/profile").contentType(MediaType.APPLICATION_JSON).content(
                "{\"fullName\":\"Demo Name\",\"email\":null,\"mobile\":\"01800000000\",\"dateOfBirth\":\"1990-05-01\",\"version\":0}"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"));
        var edit = ArgumentCaptor.forClass(ProfileEdit.class);
        verify(profiles).update(eq(owner), eq(session), edit.capture());
        assertThat(edit.getValue()).isEqualTo(
                new ProfileEdit("Demo Name", null, "01800000000", LocalDate.of(1990, 5, 1), 0L, null));
    }

    @Test
    void rejectsMissingUnknownAndCoercedFieldsBeforeAnyTransaction() throws Exception {
        for (String body : new String[]{"{}", "[]", "null", "{",
                VALID.replace("\"version\":0", "\"version\":null"),
                VALID.replace("\"version\":0", "\"version\":1.5"),
                VALID.replace("\"version\":0", "\"version\":\"0\""),
                VALID.replace("\"version\":0", "\"version\":true"),
                VALID.replace("\"version\":0", "\"version\":-1"),
                VALID.replace("\"version\":0", "\"version\":9223372036854775808"),
                VALID.replace("\"fullName\":null", "\"fullName\":1"),
                VALID.replace("\"email\":null", "\"email\":false"),
                VALID.replace("\"mobile\":\"01700000000\",", ""),
                VALID.replace("\"mobile\":\"01700000000\"", "\"mobile\":null"),
                VALID.replace("\"mobile\":\"01700000000\"", "\"mobile\":1700000000"),
                VALID.replace("\"mobile\":\"01700000000\"", "\"mobile\":true"),
                VALID.replace("\"mobile\":\"01700000000\"", "\"mobile\":[\"01700000000\"]"),
                VALID.replace("\"dateOfBirth\":null", "\"dateOfBirth\":\"1990-02-30\""),
                VALID.replace("\"dateOfBirth\":null", "\"dateOfBirth\":\"1990-5-1\""),
                VALID.replace("\"dateOfBirth\":null", "\"dateOfBirth\":19900501"),
                VALID.replace("\"version\":0", "\"version\":0,\"username\":\"another\""),
                VALID.replace("\"version\":0", "\"version\":0,\"pendingMobile\":\"01800000000\""),
                VALID.replace("\"version\":0", "\"version\":0,\"mobileVerified\":true")}) {
            mvc.perform(put("/api/user/me/profile").contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(jsonPath("$.requestId").isNotEmpty());
        }
        verifyNoInteractions(profiles);
    }

    @Test
    void nonJsonBodiesAreBounded400ErrorsOnTheProfileContract() throws Exception {
        mvc.perform(put("/api/user/me/profile").contentType(MediaType.TEXT_PLAIN).content(VALID))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(profiles);
    }

    @Test
    void passesAnOptionalCurrentPasswordThroughUnchanged() throws Exception {
        String required = VALID.substring(0, VALID.length() - 1);
        mvc.perform(put("/api/user/me/profile").contentType(MediaType.APPLICATION_JSON)
                        .content(required + ",\"currentPassword\":\" typed secret \"}"))
                .andExpect(status().isOk());
        mvc.perform(put("/api/user/me/profile").contentType(MediaType.APPLICATION_JSON)
                        .content(required + ",\"currentPassword\":\"" + "p".repeat(128) + "\"}"))
                .andExpect(status().isOk());
        mvc.perform(put("/api/user/me/profile").contentType(MediaType.APPLICATION_JSON).content(VALID))
                .andExpect(status().isOk());
        var edits = ArgumentCaptor.forClass(ProfileEdit.class);
        verify(profiles, times(3)).update(eq(owner), eq(session), edits.capture());
        assertThat(edits.getAllValues().get(0).currentPassword().equals(" typed secret ")).isTrue();
        assertThat(edits.getAllValues().get(1).currentPassword()).hasSize(128);
        assertThat(edits.getAllValues().get(2).currentPassword()).isNull();
        assertThat(edits.getAllValues()).allSatisfy(edit -> assertThat(edit.mobile()).isEqualTo("01700000000"));
    }

    @Test
    void rejectsNullCoercedOrOversizedCurrentPasswordsBeforeAnyTransaction() throws Exception {
        String required = VALID.substring(0, VALID.length() - 1);
        for (String password : new String[]{"null", "1", "true", "{}", "[]", "\"" + "p".repeat(129) + "\""}) {
            mvc.perform(put("/api/user/me/profile").contentType(MediaType.APPLICATION_JSON)
                            .content(required + ",\"currentPassword\":" + password + "}"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
        verifyNoInteractions(profiles);
    }

    @Test
    void theRemovedPendingMobileRoutesHaveNoHandler() throws Exception {
        for (var request : new org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder[]{
                post("/api/user/me/mobile-change").contentType(MediaType.APPLICATION_JSON).content("{\"mobile\":\"01800000000\"}"),
                delete("/api/user/me/mobile-change")}) {
            int status = mvc.perform(request).andReturn().getResponse().getStatus();
            assertThat(status).isIn(404, 405);
        }
        verifyNoInteractions(profiles);
    }
}
