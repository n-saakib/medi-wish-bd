package bd.mediwish.admin;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.auth.MfaStatus;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import tools.jackson.databind.json.JsonMapper;

import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

@ExtendWith(MockitoExtension.class)
class AdminProfileControllerTest {
    @Mock AdminProfileService service;
    private final JsonMapper json = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f");
    private static final CurrentUser ADMIN = new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
            new UserProfile("profile.admin", "01700000000", null, false),
            Set.of(UserRole.ADMIN), MfaStatus.VERIFIED, Set.of("ROLE_ADMIN"));

    @Test
    void invalidBodyIsRefusedBeforeTheService() {
        var controller = new AdminProfileController(service);
        assertThatThrownBy(() -> controller.search(ADMIN, json.readTree("{\"unknown\":true}")))
                .isInstanceOf(InvalidRequestException.class);
        verifyNoInteractions(service);
    }

    @Test
    void malformedIdsAreRefusedBeforeTheService() {
        var controller = new AdminProfileController(service);
        for (String id : new String[]{"not-a-uuid", "1-1-1-1-1", ""}) {
            assertThatThrownBy(() -> controller.detail(ADMIN, id)).isInstanceOf(InvalidRequestException.class);
        }
        verifyNoInteractions(service);
    }

    @Test
    void theNormalizedSearchAndExactActorAreForwarded() {
        var controller = new AdminProfileController(service);
        controller.search(ADMIN, json.readTree("{\"email\":\" DEMO@EXAMPLE.TEST \",\"page\":2,\"size\":50}"));
        verify(service).search(ADMIN.userId(), new ProfileFilter(AdminProfileAccess.FilterKind.EMAIL,
                "demo@example.test"), 2, 50);
    }

    @Test
    void aDetailUsesTheActingAdminAndParsedSubjectId() {
        new AdminProfileController(service).detail(ADMIN, ID.toString());
        verify(service).detail(ADMIN.userId(), ID);
    }
}
