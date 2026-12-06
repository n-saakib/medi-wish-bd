package bd.mediwish.admin;

import bd.mediwish.auth.AccountRecoveryCheck.Method;
import bd.mediwish.auth.AccountRecoveryCheck.Outcome;
import bd.mediwish.auth.AccountRecoveryRules.Decision;
import bd.mediwish.auth.AccountRecoveryService;
import bd.mediwish.auth.AccountRecoveryService.CheckCommand;
import bd.mediwish.auth.AccountRecoveryService.CheckResult;
import bd.mediwish.auth.AccountRecoveryService.Overview;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Strict recovery-command parsing and the HTTP shape of both Admin recovery routes. */
class AdminAccountRecoveryControllerTest {
    private static final String ID = "3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f";
    private static final String COMMAND_ID = "6f1c2a9e-1b7d-4c3e-9a51-0d2b8f4e7a10";
    private static final String VALID =
            "{\"commandId\":\"" + COMMAND_ID + "\",\"method\":\"VIDEO_CALL\",\"outcome\":\"VERIFIED\",\"password\":\"admin-secret\"}";
    private static final CurrentUser ADMIN = new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
            new UserProfile("recovery.admin", "01700000000", null, UserRole.ADMIN), Set.of(UserRole.ADMIN), Set.of("ROLE_ADMIN"));
    private final AccountRecoveryService service = mock(AccountRecoveryService.class);
    private final AdminAccountRecoveryController controller = new AdminAccountRecoveryController(service);
    private final JsonMapper json = JsonMapper.builder().build();

    @AfterEach
    void clear() { SecurityContextHolder.clearContext(); }

    @Test
    void extraMissingAndWrongTypedKeysAreRefusedBeforeTheService() {
        for (String body : new String[]{"[]", "null", "\"text\"", "{}",
                VALID.replace("}", ",\"note\":\"extra\"}"), VALID.replace("}", ",\"otp\":\"123456\"}"),
                VALID.replace("\"commandId\":\"" + COMMAND_ID + "\",", ""),
                VALID.replace("\"method\":\"VIDEO_CALL\",", ""),
                VALID.replace("\"outcome\":\"VERIFIED\",", ""),
                VALID.replace(",\"password\":\"admin-secret\"", ""),
                VALID.replace("\"" + COMMAND_ID + "\"", "42"), VALID.replace("\"" + COMMAND_ID + "\"", "null"),
                VALID.replace("\"" + COMMAND_ID + "\"", "\"not-a-uuid\""), VALID.replace("\"" + COMMAND_ID + "\"", "\"1-1-1-1-1\""),
                VALID.replace("\"VIDEO_CALL\"", "[\"VIDEO_CALL\"]"), VALID.replace("\"VIDEO_CALL\"", "\"PHONE_CALL\""),
                VALID.replace("\"VIDEO_CALL\"", "\"video_call\""), VALID.replace("\"VERIFIED\"", "true"),
                VALID.replace("\"VERIFIED\"", "\"MAYBE\""), VALID.replace("\"admin-secret\"", "123456"),
                VALID.replace("\"admin-secret\"", "null"), VALID.replace("\"admin-secret\"", "\"\""),
                VALID.replace("\"admin-secret\"", "\"   \""), VALID.replace("admin-secret", "p".repeat(129))}) {
            assertThatThrownBy(() -> controller.recordCheck(ADMIN, ID, json.readTree(body))).as(body)
                    .isInstanceOf(InvalidRequestException.class);
        }
        verifyNoInteractions(service);
    }

    @Test
    void badPathIdsAreRefusedBeforeTheService() {
        for (String id : new String[]{"not-a-uuid", "1-1-1-1-1", "", ID + "0"}) {
            assertThatThrownBy(() -> controller.overview(ADMIN, id)).isInstanceOf(InvalidRequestException.class);
            assertThatThrownBy(() -> controller.recordCheck(ADMIN, id, json.readTree(VALID))).isInstanceOf(InvalidRequestException.class);
        }
        verifyNoInteractions(service);
    }

    @Test
    void aValidCommandForwardsTheActorTargetAndExactValues() {
        controller.recordCheck(ADMIN, ID, json.readTree(VALID.replace("admin-secret", "p".repeat(128))));
        controller.recordCheck(ADMIN, ID, json.readTree(VALID.replace("VIDEO_CALL", "IN_PERSON").replace("\"VERIFIED\"", "\"NOT_VERIFIED\"")));
        verify(service).recordCheck(ADMIN, UUID.fromString(ID),
                new CheckCommand(UUID.fromString(COMMAND_ID), Method.VIDEO_CALL, Outcome.VERIFIED, "p".repeat(128)));
        verify(service).recordCheck(ADMIN, UUID.fromString(ID),
                new CheckCommand(UUID.fromString(COMMAND_ID), Method.IN_PERSON, Outcome.NOT_VERIFIED, "admin-secret"));
    }

    @Test
    void bothRoutesAnswerNoStoreAndANonJsonCommandIsA400() throws Exception {
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(ADMIN, null, List.of()));
        var at = Instant.parse("2026-12-05T09:50:00Z");
        when(service.overview(ADMIN, UUID.fromString(ID))).thenReturn(new Overview(Decision.ELIGIBLE, null, List.of()));
        when(service.recordCheck(any(), any(), any())).thenReturn(new CheckResult(UUID.randomUUID(), at, Method.VIDEO_CALL,
                Outcome.VERIFIED, "recover_demo", "7KQ2-M9XD-4HTR", at.plusSeconds(1800), false));
        var mvc = WebTestFixtures.catalogMvc(controller);
        mvc.perform(get("/api/admin/users/" + ID + "/account-recovery")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.eligibility").value("ELIGIBLE"))
                .andExpect(jsonPath("$.pendingCodeExpiresAt").isEmpty())
                .andExpect(jsonPath("$.checks").isArray());
        mvc.perform(post("/api/admin/users/" + ID + "/account-recovery").contentType(MediaType.APPLICATION_JSON).content(VALID))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.recoveryCode").value("7KQ2-M9XD-4HTR"))
                .andExpect(jsonPath("$.codeExpiresAt").value("2026-12-05T10:20:00Z"))
                .andExpect(jsonPath("$.replayed").value(false));
        mvc.perform(post("/api/admin/users/" + ID + "/account-recovery").contentType(MediaType.TEXT_PLAIN).content(VALID))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verify(service).recordCheck(any(), any(), any());
    }
}
