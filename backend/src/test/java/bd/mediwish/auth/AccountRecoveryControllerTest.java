package bd.mediwish.auth;

import bd.mediwish.user.UserIdentifierNormalizer;
import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Strict completion parsing before any lookup, and the completion route's HTTP shape. */
class AccountRecoveryControllerTest {
    private static final String VALID = "{\"username\":\"recover_demo\",\"recoveryCode\":\"7KQ2-M9XD-4HTR\",\"newPassword\":\"new-secret\"}";
    private final AccountRecoveryService service = mock(AccountRecoveryService.class);
    private final PublicAuthLimiter limits = mock(PublicAuthLimiter.class);
    private final AccountRecoveryController controller =
            new AccountRecoveryController(service, new UserIdentifierNormalizer(), limits);
    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void aStrictBodyMalformedCodesAndBadPasswordsAreRefusedBeforeTheService() {
        for (String body : new String[]{"[]", "null", "{}", VALID.replace("}", ",\"note\":\"extra\"}"),
                VALID.replace("\"username\":\"recover_demo\",", ""), VALID.replace("\"recoveryCode\":\"7KQ2-M9XD-4HTR\",", ""),
                VALID.replace(",\"newPassword\":\"new-secret\"", ""),
                VALID.replace("\"recover_demo\"", "42"), VALID.replace("\"recover_demo\"", "null"),
                VALID.replace("\"recover_demo\"", "\"\""), VALID.replace("\"recover_demo\"", "\"   \""),
                VALID.replace("recover_demo", "u".repeat(51)),
                VALID.replace("recover_demo", "recover\\u0000demo"), VALID.replace("recover_demo", "recover\\u0007demo"),
                VALID.replace("\"7KQ2-M9XD-4HTR\"", "123456789012"), VALID.replace("7KQ2-M9XD-4HTR", "7KQ2-M9XD-4HT"),
                VALID.replace("7KQ2-M9XD-4HTR", "7KQ2-M9XD-4HTRA"), VALID.replace("7KQ2-M9XD-4HTR", "UKQ2-M9XD-4HTR"),
                VALID.replace("\"new-secret\"", "[\"new-secret\"]"), VALID.replace("new-secret", "p".repeat(5)),
                VALID.replace("new-secret", "p".repeat(31)), VALID.replace("new-secret", "      "),
                // T65 U-B8: a Bengali digit (U+09E8) in the code is never mapped to the Latin 2.
                VALID.replace("7KQ2-M9XD-4HTR", "7KQ\u09E8-M9XD-4HTR")}) {
            assertThatThrownBy(() -> complete(body)).as(body).isInstanceOf(InvalidRequestException.class);
        }
        // A malformed request takes no attempt slot.
        verifyNoInteractions(service, limits);
    }

    @Test
    void aRefusedAddressNeverReachesTheService() {
        var request = new MockHttpServletRequest();
        request.setRemoteAddr("192.0.2.7");
        doThrow(new TooManyAttemptsException()).when(limits).recovery("192.0.2.7");

        assertThatThrownBy(() -> controller.complete(json.readTree(VALID), request))
                .isInstanceOf(TooManyAttemptsException.class);
        verifyNoInteractions(service);
    }

    @Test
    void theNormalizedUsernameAndCodeAreForwarded() {
        complete(VALID.replace("recover_demo", "  Recover_Demo ").replace("7KQ2-M9XD-4HTR", "7kq2 m9xd 4htr")
                .replace("new-secret", "p".repeat(30)));
        verify(service).complete("recover_demo", "7KQ2M9XD4HTR", "p".repeat(30));

        // T65 U-B8: Bengali digits in the username and password are kept as typed.
        complete(VALID.replace("recover_demo", "Napa\u09E7\u09E8")
                .replace("new-secret", "secret\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC"));
        verify(service).complete("napa\u09E7\u09E8", "7KQ2M9XD4HTR", "secret\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC");
    }

    @Test
    void successIsA204AndEveryCompletionFailureIsTheUniformCodeError() throws Exception {
        var mvc = WebTestFixtures.catalogMvc(controller);
        mvc.perform(post("/api/auth/account-recovery/complete").contentType(MediaType.APPLICATION_JSON).content(VALID))
                .andExpect(status().isNoContent()).andExpect(header().string("Cache-Control", "no-store"));
        doThrow(RecoveryCodeInvalidException.class).when(service).complete("recover_demo", "7KQ2M9XD4HTR", "new-secret");
        var result = mvc.perform(post("/api/auth/account-recovery/complete").contentType(MediaType.APPLICATION_JSON).content(VALID))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("RECOVERY_CODE_INVALID"))
                .andExpect(jsonPath("$.message").value("That code is wrong or has expired. Ask support for a new code."));
        result.andExpect(jsonPath("$.requestId").value(result.andReturn().getResponse().getHeader("X-Request-ID")));
        mvc.perform(post("/api/auth/account-recovery/complete").contentType(MediaType.TEXT_PLAIN).content(VALID))
                .andExpect(status().isUnsupportedMediaType()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }

    private void complete(String body) {
        controller.complete(json.readTree(body), new MockHttpServletRequest());
    }
}
