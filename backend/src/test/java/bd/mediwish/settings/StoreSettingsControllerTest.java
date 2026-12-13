package bd.mediwish.settings;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Ticket 32 U1 (plan D2): the Admin option routes over a mocked service; the PUT body is exactly one boolean. Ticket 38
 * U-B2: the cutoff routes answer {@code {cutoff, changes}} and the PUT body is exactly one of the three cutoff names.
 */
class StoreSettingsControllerTest {
    private static final String ROUTE = StoreSettingsController.ROUTE;
    private final UUID admin = UUID.randomUUID();
    private final StoreSettingsService settings = mock(StoreSettingsService.class);
    private MockMvc mvc;

    @BeforeEach
    void start() {
        var principal = new CurrentUser(admin, UUID.randomUUID(),
                new UserProfile("synthetic", "01700000000", null, UserRole.ADMIN), Set.of(UserRole.ADMIN),
                Set.of("ROLE_ADMIN"));
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        mvc = WebTestFixtures.catalogMvc(new StoreSettingsController(settings));
    }

    @AfterEach
    void stop() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void theReadAndTheChangeAnswerTheValue() throws Exception {
        when(settings.guestPasswordEmailEnabled()).thenReturn(false);
        mvc.perform(get(ROUTE)).andExpect(status().isOk()).andExpect(content().json("{\"enabled\":false}", true))
                .andExpect(header().string("Cache-Control", "no-store"));
        when(settings.setGuestPasswordEmail(admin, true)).thenReturn(true);
        mvc.perform(put(ROUTE).contentType(MediaType.APPLICATION_JSON).content("{\"enabled\":true}"))
                .andExpect(status().isOk()).andExpect(content().json("{\"enabled\":true}", true));
        verify(settings).setGuestPasswordEmail(admin, true);
    }

    @Test
    void anyOtherBodyIsRefusedBeforeTheService() throws Exception {
        for (String body : new String[] {"", "{", "null", "[]", "{}", "{\"enabled\":\"true\"}", "{\"enabled\":1}",
                "{\"enabled\":null}", "{\"enabled\":true,\"updatedBy\":\"x\"}", "{\"value\":true}"}) {
            mvc.perform(put(ROUTE).contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
        mvc.perform(put(ROUTE).contentType(MediaType.TEXT_PLAIN).content("{\"enabled\":true}"))
                .andExpect(status().isUnsupportedMediaType());
        verify(settings, never()).setGuestPasswordEmail(any(), anyBoolean());
    }

    // Ticket 38 U-B2
    @Test
    void theCutoffReadAndChangeAnswerTheSettingWithItsChanges() throws Exception {
        var change = new StoreSettingsService.CutoffChange("2026-12-12T09:15:00.123456Z", Cutoff.READY_FOR_DELIVERY,
                Cutoff.CONFIRMED, null);
        when(settings.cancellationCutoffSetting())
                .thenReturn(new StoreSettingsService.CutoffSetting(Cutoff.READY_FOR_DELIVERY, List.of()));
        mvc.perform(get(StoreSettingsController.CUTOFF_ROUTE)).andExpect(status().isOk())
                .andExpect(content().json("{\"cutoff\":\"READY_FOR_DELIVERY\",\"changes\":[]}", true))
                .andExpect(header().string("Cache-Control", "no-store"));
        for (Cutoff cutoff : Cutoff.values()) {
            when(settings.setCancellationCutoff(cutoff, admin))
                    .thenReturn(new StoreSettingsService.CutoffSetting(cutoff, List.of(change)));
            mvc.perform(put(StoreSettingsController.CUTOFF_ROUTE).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"cutoff\":\"" + cutoff.name() + "\"}"))
                    .andExpect(status().isOk())
                    .andExpect(content().string("{\"cutoff\":\"" + cutoff.name() + "\",\"changes\":[{"
                            + "\"at\":\"2026-12-12T09:15:00.123456Z\",\"oldCutoff\":\"READY_FOR_DELIVERY\","
                            + "\"newCutoff\":\"CONFIRMED\",\"actor\":null}]}"));
            verify(settings).setCancellationCutoff(cutoff, admin);
        }
    }

    // Ticket 38 U-B2
    @Test
    void anyOtherCutoffBodyIsRefusedBeforeTheService() throws Exception {
        for (String body : new String[] {"", "{", "null", "[]", "{}", "\"CONFIRMED\"", "{\"cutoff\":null}",
                "{\"cutoff\":1}", "{\"cutoff\":[\"CONFIRMED\"]}", "{\"cutoff\":\"confirmed\"}",
                "{\"cutoff\":\" CONFIRMED\"}", "{\"cutoff\":\"PLACED\"}", "{\"cutoff\":\"DELIVERED\"}",
                "{\"cutoff\":\"CONFIRMED\",\"extra\":true}", "{\"value\":\"CONFIRMED\"}"}) {
            mvc.perform(put(StoreSettingsController.CUTOFF_ROUTE).contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
        mvc.perform(put(StoreSettingsController.CUTOFF_ROUTE).contentType(MediaType.TEXT_PLAIN)
                        .content("{\"cutoff\":\"CONFIRMED\"}"))
                .andExpect(status().isUnsupportedMediaType());
        verify(settings, never()).setCancellationCutoff(any(), any());
    }
}
