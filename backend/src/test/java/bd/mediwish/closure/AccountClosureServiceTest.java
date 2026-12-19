package bd.mediwish.closure;

import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.CurrentPasswordConfirmation;
import bd.mediwish.auth.CurrentPasswordInvalidException;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.auth.TooManyAttemptsException;
import bd.mediwish.order.OpenOrderWork;
import bd.mediwish.user.AccountClosingException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/** Ticket 46 U-B3: the request's check order, the microsecond time and the progress read, over mocked collaborators. */
class AccountClosureServiceTest {
    /** Nanosecond precision, as {@code Clock.systemUTC()} can give on Windows; PostgreSQL keeps microseconds. */
    private static final Instant NOW = Instant.parse("2026-12-16T09:30:12.345678912Z");
    private static final Instant MICROS = Instant.parse("2026-12-16T09:30:12.345678Z");

    private final UserRepository users = mock(UserRepository.class);
    private final CurrentPasswordConfirmation currentPassword = mock(CurrentPasswordConfirmation.class);
    private final OpenOrderWork openWork = mock(OpenOrderWork.class);
    private AccountClosureService service;
    private User user;
    private CurrentUser current;

    @BeforeEach
    void setUp() {
        service = new AccountClosureService(users, currentPassword, openWork, Clock.fixed(NOW, ZoneOffset.UTC));
        user = new User("closing_1", "01700000000", null, "encoded");
        current = principal(user);
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        when(users.findById(user.id())).thenReturn(Optional.of(user));
        when(openWork.count(user.id())).thenReturn(2);
    }

    @Test
    void successConfirmsThePasswordThenStoresTheMicrosecondTimeAndCountsOpenWork() {
        AccountClosureView view = service.request(current, "secret");

        assertThat(view).isEqualTo(new AccountClosureView(AccountState.CLOSURE_REQUESTED, MICROS, 2));
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(user.closureRequestedAt()).isEqualTo(MICROS);
        InOrder order = inOrder(users, currentPassword, openWork);
        order.verify(users).findByIdForUpdate(user.id());
        order.verify(currentPassword).confirm(user, "secret");
        order.verify(openWork).count(user.id());
        assertThat(service.status(user.id())).isEqualTo(view);
    }

    @Test
    void aStaffRoleIsRefusedBeforeAnyPasswordCall() {
        user.replaceRole(UserRole.MODERATOR);

        assertThatThrownBy(() -> service.request(current, "secret")).isInstanceOf(AccessDeniedException.class);

        verifyNoInteractions(currentPassword, openWork);
        assertThat(user.accountState()).isEqualTo(AccountState.ACTIVE);
        assertThat(user.closureRequestedAt()).isNull();
    }

    @Test
    void aClosingStaffAccountIsRefusedAsForbiddenBeforeTheClosingConflict() {
        user.replaceRole(UserRole.MODERATOR);
        ReflectionTestUtils.setField(user, "accountState", AccountState.CLOSURE_REQUESTED);

        assertThatThrownBy(() -> service.request(current, "secret")).isInstanceOf(AccessDeniedException.class);

        verifyNoInteractions(currentPassword, openWork);
    }

    @Test
    void aClosingAccountIsRefusedBeforeThePasswordIsCheckedOrCounted() {
        user.requestClosure(MICROS);

        assertThatThrownBy(() -> service.request(current, "secret")).isInstanceOf(AccountClosingException.class);

        verifyNoInteractions(currentPassword, openWork);
        assertThat(user.closureRequestedAt()).isEqualTo(MICROS);
    }

    @Test
    void anExhaustedWindowAndAWrongPasswordLeaveTheAccountActive() {
        doThrow(new TooManyAttemptsException()).when(currentPassword).confirm(user, "secret");
        assertThatThrownBy(() -> service.request(current, "secret")).isInstanceOf(TooManyAttemptsException.class);
        doThrow(new CurrentPasswordInvalidException()).when(currentPassword).confirm(user, "wrong");
        assertThatThrownBy(() -> service.request(current, "wrong")).isInstanceOf(CurrentPasswordInvalidException.class);

        assertThat(user.accountState()).isEqualTo(AccountState.ACTIVE);
        assertThat(user.closureRequestedAt()).isNull();
        verify(openWork, never()).count(any());
    }

    @Test
    void anUnknownUserIsNotAuthenticated() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.empty());
        when(users.findById(user.id())).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.request(current, "secret")).isInstanceOf(AuthenticationRequiredException.class);
        assertThatThrownBy(() -> service.status(user.id())).isInstanceOf(AuthenticationRequiredException.class);
        verifyNoInteractions(currentPassword, openWork);
    }

    @Test
    void statusReadsStateAndTimeFromOneUserReadAndAnswersNullWithoutARecordedTime() {
        assertThat(service.status(user.id())).isEqualTo(new AccountClosureView(AccountState.ACTIVE, null, 2));
        // A closing account set outside the request (an older fixture) has no recorded time.
        ReflectionTestUtils.setField(user, "accountState", AccountState.CLOSURE_REQUESTED);
        assertThat(service.status(user.id()))
                .isEqualTo(new AccountClosureView(AccountState.CLOSURE_REQUESTED, null, 2));
        verify(users, times(2)).findById(user.id());
        verify(users, never()).findByIdForUpdate(any());
    }

    @Test
    void statusRefusesAStaffRoleBeforeCounting() {
        user.replaceRole(UserRole.ADMIN);

        assertThatThrownBy(() -> service.status(user.id())).isInstanceOf(AccessDeniedException.class);

        verifyNoInteractions(openWork);
        verifyNoMoreInteractions(currentPassword);
    }

    private static CurrentUser principal(User user) {
        return new CurrentUser(user.id(), java.util.UUID.randomUUID(),
                new UserProfile(user.username(), user.mobile(), null, UserRole.CUSTOMER), Set.of(UserRole.CUSTOMER),
                Set.of("ROLE_CUSTOMER"));
    }
}
