package bd.mediwish.auth;

import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.mockito.Mockito.*;

class ContactChangeSecurityTest {
    private static final UUID USER = UUID.randomUUID();
    private static final UUID SESSION = UUID.randomUUID();

    private final SessionService sessions = mock(SessionService.class);
    private final SecurityAuditLog audit = mock(SecurityAuditLog.class);
    private final ContactChangeSecurity security = new ContactChangeSecurity(sessions, audit);

    @Test
    void anEmailChangeIsAuditedAndEndsOnlyTheOtherSessions() {
        security.changed(USER, true, false, SESSION);

        var order = inOrder(audit, sessions);
        order.verify(audit).record(SecurityAuditEvent.Type.EMAIL_CHANGED, USER, SESSION);
        order.verify(sessions).revokeOthersForUser(USER, SESSION, RevocationReason.EMAIL_CHANGED);
        verifyNoMoreInteractions(audit, sessions);
    }

    @Test
    void aMobileChangeIsAuditedAndEndsOnlyTheOtherSessions() {
        security.changed(USER, false, true, SESSION);

        var order = inOrder(audit, sessions);
        order.verify(audit).record(SecurityAuditEvent.Type.MOBILE_CHANGED, USER, SESSION);
        order.verify(sessions).revokeOthersForUser(USER, SESSION, RevocationReason.MOBILE_CHANGED);
        verifyNoMoreInteractions(audit, sessions);
    }

    @Test
    void changingBothRecordsBothEventsAndRevokesOnceForTheEmailChange() {
        security.changed(USER, true, true, SESSION);

        verify(audit).record(SecurityAuditEvent.Type.EMAIL_CHANGED, USER, SESSION);
        verify(audit).record(SecurityAuditEvent.Type.MOBILE_CHANGED, USER, SESSION);
        verify(sessions, times(1)).revokeOthersForUser(USER, SESSION, RevocationReason.EMAIL_CHANGED);
        verifyNoMoreInteractions(audit, sessions);
    }

    @Test
    void aNameOrDateOfBirthOnlySaveAuditsAndRevokesNothing() {
        security.changed(USER, false, false, SESSION);

        verifyNoInteractions(audit, sessions);
    }
}
