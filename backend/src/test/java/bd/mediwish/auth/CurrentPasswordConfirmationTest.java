package bd.mediwish.auth;

import bd.mediwish.testsupport.TestAuthSettings;
import bd.mediwish.user.User;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class CurrentPasswordConfirmationTest {
    private static final User USER = new User("contact_owner", "01700000001", "owner@example.test", "encoded");
    private static final Instant NOW = Instant.parse("2026-10-19T00:00:00Z");

    private final HashMap<UUID, CurrentPasswordAttemptLimit> rows = new HashMap<>();
    private final CurrentPasswordAttemptLimitRepository limits = mock(CurrentPasswordAttemptLimitRepository.class);
    private final PasswordEncoder passwords = mock(PasswordEncoder.class);
    private final SecurityAuditLog audit = mock(SecurityAuditLog.class);
    private final Clock clock = mock(Clock.class);
    private CurrentPasswordConfirmation confirmation;

    @BeforeEach
    void setUp() {
        when(limits.findByIdForUpdate(any())).thenAnswer(call -> Optional.ofNullable(rows.get(call.getArgument(0))));
        when(limits.save(any())).thenAnswer(call -> {
            CurrentPasswordAttemptLimit row = call.getArgument(0);
            rows.put(USER.id(), row);
            return row;
        });
        doAnswer(call -> rows.values().remove(call.getArgument(0))).when(limits).delete(any());
        when(passwords.matches("correct", "encoded")).thenReturn(true);
        when(clock.instant()).thenReturn(NOW);
        confirmation = new CurrentPasswordConfirmation(limits, passwords, audit, TestAuthSettings.properties(), clock);
    }

    @Test
    void aMissingBlankOrWrongPasswordIsCountedAuditedAndRefused() {
        String[] wrong = {null, "", " ", "wrong"};
        for (int index = 0; index < wrong.length; index++) {
            String password = wrong[index];
            assertThatThrownBy(() -> confirmation.confirm(USER, password))
                    .isInstanceOf(CurrentPasswordInvalidException.class);
            assertThat(rows.get(USER.id()).attempts()).isEqualTo(index + 1);
        }
        verify(audit, times(4)).record(SecurityAuditEvent.Type.CURRENT_PASSWORD_FAILED, USER.id(), null);
        verify(passwords, never()).matches(isNull(), anyString());
        verify(passwords, never()).matches(eq(""), anyString());
        verify(passwords, never()).matches(eq(" "), anyString());
    }

    @Test
    void anExhaustedWindowRefusesEvenTheRightPasswordWithoutHashingOrAuditing() {
        for (int attempt = 0; attempt < 5; attempt++) {
            assertThatThrownBy(() -> confirmation.confirm(USER, "wrong"))
                    .isInstanceOf(CurrentPasswordInvalidException.class);
        }
        clearInvocations(passwords, audit, limits);

        assertThatThrownBy(() -> confirmation.confirm(USER, "correct")).isInstanceOf(TooManyAttemptsException.class);
        assertThatThrownBy(() -> confirmation.confirm(USER, "wrong")).isInstanceOf(TooManyAttemptsException.class);

        verifyNoInteractions(passwords, audit);
        verify(limits, never()).save(any());
        assertThat(rows.get(USER.id()).attempts()).isEqualTo(5);
    }

    @Test
    void anExpiredWindowAllowsAgainAndAWrongAttemptStartsANewCount() {
        for (int attempt = 0; attempt < 5; attempt++) {
            assertThatThrownBy(() -> confirmation.confirm(USER, "wrong"))
                    .isInstanceOf(CurrentPasswordInvalidException.class);
        }
        when(clock.instant()).thenReturn(NOW.plusSeconds(3600));

        assertThatThrownBy(() -> confirmation.confirm(USER, "wrong")).isInstanceOf(CurrentPasswordInvalidException.class);
        assertThat(rows.get(USER.id()).attempts()).isOne();
        confirmation.confirm(USER, "correct");
        assertThat(rows).isEmpty();
    }

    @Test
    void aCorrectPasswordDeletesTheCounterSoEachCycleGetsTheFullAllowance() {
        for (int cycle = 0; cycle < 2; cycle++) {
            for (int wrong = 0; wrong < 4; wrong++) {
                assertThatThrownBy(() -> confirmation.confirm(USER, "wrong"))
                        .isInstanceOf(CurrentPasswordInvalidException.class);
            }
            confirmation.confirm(USER, "correct");
            assertThat(rows).isEmpty();
        }
        verify(limits, times(2)).delete(any());
    }

    @Test
    void aCorrectPasswordWithNoCounterWritesNothing() {
        confirmation.confirm(USER, "correct");

        verify(limits, never()).save(any());
        verify(limits, never()).delete(any());
        verifyNoInteractions(audit);
    }
}
