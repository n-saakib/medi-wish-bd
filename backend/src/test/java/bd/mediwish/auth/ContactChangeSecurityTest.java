package bd.mediwish.auth;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.UUID;

import static org.mockito.Mockito.*;

class ContactChangeSecurityTest {
    private static final UUID USER = UUID.randomUUID();
    private static final UUID SESSION = UUID.randomUUID();

    private final SessionService sessions = mock(SessionService.class);
    private final SecurityAuditLog audit = mock(SecurityAuditLog.class);
    private final ContactChangeSecurity security = new ContactChangeSecurity(sessions, audit);

    @ParameterizedTest(name = "email {0}, mobile {1}: {2}, revoked as {3}")
    @CsvSource({
            "true, false, EMAIL_CHANGED, EMAIL_CHANGED",
            "false, true, MOBILE_CHANGED, MOBILE_CHANGED",
            "true, true, EMAIL_CHANGED MOBILE_CHANGED, EMAIL_CHANGED"})
    void aContactChangeIsAuditedPerFieldAndRevokesTheOtherSessionsOnce(boolean email, boolean mobile, String events,
            RevocationReason reason) {
        security.changed(USER, email, mobile, SESSION);

        var order = inOrder(audit, sessions);
        for (String event : events.split(" ")) {
            order.verify(audit).record(SecurityAuditEvent.Type.valueOf(event), USER, SESSION);
        }
        order.verify(sessions).revokeOthersForUser(USER, SESSION, reason);
        verifyNoMoreInteractions(audit, sessions);
    }

    @Test
    void aNameOrDateOfBirthOnlySaveAuditsAndRevokesNothing() {
        security.changed(USER, false, false, SESSION);

        verifyNoInteractions(audit, sessions);
    }
}
