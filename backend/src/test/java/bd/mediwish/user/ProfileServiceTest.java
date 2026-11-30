package bd.mediwish.user;

import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.ContactChangeSecurity;
import bd.mediwish.auth.CurrentPasswordConfirmation;
import bd.mediwish.auth.CurrentPasswordInvalidException;
import bd.mediwish.web.StaleUpdateException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DataIntegrityViolationException;

import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class ProfileServiceTest {
    private static final String MOBILE = "01700000000";
    private static final String NEW_MOBILE = "01800000000";

    @Mock UserRepository users;
    @Mock CurrentPasswordConfirmation currentPassword;
    @Mock ContactChangeSecurity contactChanges;
    private final UUID sessionId = UUID.randomUUID();
    private ProfileService service;
    private User user;

    @BeforeEach
    void setUp() {
        user = new User("alice_1", MOBILE, "alice@example.test", "encoded");
        service = new ProfileService(users, new UserIdentifierNormalizer(),
                Clock.fixed(Instant.parse("2026-10-03T23:30:00Z"), ZoneOffset.UTC), currentPassword, contactChanges);
    }

    @ParameterizedTest
    @CsvSource(value = {"NULL,new@example.test", "alice@example.test,new@example.test", "alice@example.test,NULL"},
            nullValues = "NULL")
    void settingChangingOrClearingEmailConfirmsThePasswordAndKeepsOnlyTheSavingSession(String oldEmail, String newEmail) {
        user.updateProfile(null, MOBILE, oldEmail, null);
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        ProfileView saved = service.update(user.id(), sessionId,
                new ProfileEdit(null, newEmail, MOBILE, null, 0L, "  current-secret  "));

        assertThat(saved.email()).isEqualTo(newEmail);
        assertThat(saved.version()).isOne();
        verify(currentPassword).confirm(user, "  current-secret  ");
        verify(contactChanges).changed(user.id(), true, false, sessionId);
    }

    @Test
    void aNameAndDateOfBirthSaveNeedsNoPasswordAndRevokesNothing() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        ProfileView saved = service.update(user.id(), sessionId,
                new ProfileEdit("New Name", user.email(), MOBILE, LocalDate.of(1990, 5, 1), 0L, null));

        assertThat(saved.fullName()).isEqualTo("New Name");
        assertThat(saved.dateOfBirth()).isEqualTo(LocalDate.of(1990, 5, 1));
        assertThat(saved.version()).isOne();
        verifyNoInteractions(currentPassword);
        verify(contactChanges).changed(user.id(), false, false, sessionId);
    }

    @Test
    void aMobileChangeConfirmsThePasswordAppliesBumpsTheVersionAndReportsTheChange() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        ProfileView saved = service.update(user.id(), sessionId,
                new ProfileEdit(null, user.email(), " " + NEW_MOBILE + " ", null, 0L, "current-secret"));

        assertThat(saved.mobile()).isEqualTo(NEW_MOBILE);
        assertThat(user.mobile()).isEqualTo(NEW_MOBILE);
        assertThat(saved.version()).isOne();
        var order = inOrder(currentPassword, users, contactChanges);
        order.verify(currentPassword).confirm(user, "current-secret");
        order.verify(users).existsByMobileAndIdNot(NEW_MOBILE, user.id());
        order.verify(users).flush();
        order.verify(contactChanges).changed(user.id(), false, true, sessionId);
        verify(users, never()).existsByEmailIgnoreCaseAndIdNot(any(), any());
    }

    @Test
    void changingEmailAndMobileTogetherReportsBoth() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        service.update(user.id(), sessionId,
                new ProfileEdit(null, "new@example.test", NEW_MOBILE, null, 0L, "current-secret"));

        verify(currentPassword, times(1)).confirm(user, "current-secret");
        verify(contactChanges).changed(user.id(), true, true, sessionId);
    }

    @Test
    void aWrongPasswordRefusesAMobileChangeBeforeOwnershipOrMutation() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        doThrow(new CurrentPasswordInvalidException()).when(currentPassword).confirm(user, "wrong-secret");

        assertThatThrownBy(() -> service.update(user.id(), sessionId,
                new ProfileEdit("Changed Name", user.email(), NEW_MOBILE, null, 0L, "wrong-secret")))
                .isInstanceOf(CurrentPasswordInvalidException.class);

        assertUnchanged();
        verify(users, never()).existsByMobileAndIdNot(any(), any());
        verifyNoInteractions(contactChanges);
    }

    @Test
    void aMissingCurrentPasswordRefusesAnEmailOrMobileChangeBeforeOwnershipOrMutation() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        doThrow(new CurrentPasswordInvalidException()).when(currentPassword).confirm(user, null);

        for (ProfileEdit edit : new ProfileEdit[]{
                new ProfileEdit("Changed Name", "new@example.test", MOBILE, null, 0L, null),
                new ProfileEdit("Changed Name", user.email(), NEW_MOBILE, null, 0L, null)}) {
            assertThatThrownBy(() -> service.update(user.id(), sessionId, edit))
                    .isInstanceOf(CurrentPasswordInvalidException.class);
        }

        assertUnchanged();
        verify(users, never()).existsByEmailIgnoreCaseAndIdNot(any(), any());
        verify(users, never()).existsByMobileAndIdNot(any(), any());
        verifyNoInteractions(contactChanges);
    }

    @Test
    void aTakenMobileIsRefusedAfterThePasswordWithoutChangingTheProfile() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        when(users.existsByMobileAndIdNot(NEW_MOBILE, user.id())).thenReturn(true);

        assertThatThrownBy(() -> service.update(user.id(), sessionId,
                new ProfileEdit(null, user.email(), NEW_MOBILE, null, 0L, "current-secret")))
                .isInstanceOf(UserService.DuplicateUserException.class);

        assertUnchanged();
        verify(currentPassword).confirm(user, "current-secret");
        verify(users, never()).flush();
        verifyNoInteractions(contactChanges);
    }

    @Test
    void anInvalidOrMissingMobileIsRejectedBeforeAnyPasswordCheck() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        for (String mobile : new String[]{"123", "+8801800000000", "0180000000x", null, ""}) {
            assertThatThrownBy(() -> service.update(user.id(), sessionId,
                    new ProfileEdit(null, user.email(), mobile, null, 0L, "current-secret")))
                    .isInstanceOf(InvalidProfileException.class)
                    .satisfies(error -> assertThat(((InvalidProfileException) error).field()).isEqualTo("mobile"));
        }

        assertUnchanged();
        verifyNoInteractions(currentPassword, contactChanges);
    }

    @Test
    void aStaleMobileChangeIsRefusedBeforeThePasswordCheck() {
        user.bumpProfileVersion();
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> service.update(user.id(), sessionId,
                new ProfileEdit(null, user.email(), NEW_MOBILE, null, 0L, "current-secret")))
                .isInstanceOf(StaleUpdateException.class);

        assertThat(user.mobile()).isEqualTo(MOBILE);
        assertThat(user.profileVersion()).isOne();
        verifyNoInteractions(currentPassword, contactChanges);
    }

    @Test
    void anUnchangedMobileWithSurroundingSpacesNeedsNoPassword() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        ProfileView saved = service.update(user.id(), sessionId,
                new ProfileEdit("Alice", user.email(), "  " + MOBILE + "  ", null, 0L, null));

        assertThat(saved.mobile()).isEqualTo(MOBILE);
        assertThat(saved.fullName()).isEqualTo("Alice");
        verifyNoInteractions(currentPassword);
        verify(users, never()).existsByMobileAndIdNot(any(), any());
        verify(contactChanges).changed(user.id(), false, false, sessionId);
    }

    @Test
    void readsOneOwnerOnlyProjection() {
        ProfileView expected = ProfileView.from(user);
        when(users.findProfileById(user.id())).thenReturn(Optional.of(expected));

        assertThat(service.profile(user.id())).isEqualTo(expected);
    }

    @Test
    void savesValidatedValuesAndTheDhakaDateBoundary() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        ProfileView saved = service.update(user.id(), sessionId, new ProfileEdit("  Alice   Example ",
                " NEW@Example.test ", MOBILE, LocalDate.of(2026, 10, 4), 0L, "current-secret"));

        assertThat(saved).isEqualTo(ProfileView.from(user));
        assertThat(saved).extracting(ProfileView::fullName, ProfileView::email, ProfileView::version)
                .containsExactly("Alice Example", "new@example.test", 1L);
        verify(users).flush();
    }

    @Test
    void aNormalizedNoOpWithAnOldVersionLeavesTheStoredVersionUntouched() {
        user.updateProfile("Alice Example", MOBILE, "alice@example.test", null);
        user.bumpProfileVersion();
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        ProfileView saved = service.update(user.id(), sessionId, new ProfileEdit("  Alice   Example  ",
                "ALICE@EXAMPLE.TEST", MOBILE, null, 0L, "ignored-secret"));

        assertThat(saved.version()).isEqualTo(1);
        verify(users, never()).flush();
        verifyNoInteractions(currentPassword, contactChanges);
    }

    @Test
    void aDifferentStaleSaveIsRefusedBeforeCheckingEmailOwnership() {
        user.bumpProfileVersion();
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> service.update(user.id(), sessionId,
                new ProfileEdit("Stale", user.email(), MOBILE, null, 0L, null)))
                .isInstanceOf(StaleUpdateException.class);
        verify(users, never()).existsByEmailIgnoreCaseAndIdNot(any(), any());
        assertThat(user.fullName()).isNull();
        verifyNoInteractions(currentPassword, contactChanges);
    }

    @Test
    void aTakenEmailIsRefusedWithoutChangingTheProfile() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        when(users.existsByEmailIgnoreCaseAndIdNot("taken@example.test", user.id())).thenReturn(true);

        assertThatThrownBy(() -> service.update(user.id(), sessionId,
                new ProfileEdit(null, "taken@example.test", MOBILE, null, 0L, "current-secret")))
                .isInstanceOf(UserService.DuplicateUserException.class);
        assertUnchanged();
        verify(currentPassword).confirm(user, "current-secret");
        verifyNoInteractions(contactChanges);
    }

    @Test
    void databaseUniquenessRaceIsReturnedAsDuplicateUser() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        doThrow(new DataIntegrityViolationException("unique", new SQLException("duplicate", "23505")))
                .when(users).flush();

        assertThatThrownBy(() -> service.update(user.id(), sessionId,
                new ProfileEdit(null, user.email(), NEW_MOBILE, null, 0L, "current-secret")))
                .isInstanceOf(UserService.DuplicateUserException.class);
        verifyNoInteractions(contactChanges);
    }

    @Test
    void closingAccountIsRefusedBeforeValidationNoOpOrVersionChecks() {
        User closing = mock(User.class);
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(closing));
        when(closing.accountState()).thenReturn(AccountState.CLOSURE_REQUESTED);

        for (ProfileEdit edit : new ProfileEdit[]{
                new ProfileEdit("Invalid\nName", "invalid", "123", null, -1L, null),
                new ProfileEdit(null, null, MOBILE, null, 0L, null),
                new ProfileEdit("Stale", null, NEW_MOBILE, null, 1L, null)}) {
            assertThatThrownBy(() -> service.update(user.id(), sessionId, edit)).isInstanceOf(AccountClosingException.class);
        }

        verify(users, times(3)).findByIdForUpdate(user.id());
        verify(closing, times(3)).accountState();
        verifyNoMoreInteractions(users, closing);
        verifyNoInteractions(currentPassword, contactChanges);
    }

    @Test
    void aMissingCallerCannotReadOrUpdateAProfile() {
        UUID missing = UUID.randomUUID();
        when(users.findProfileById(missing)).thenReturn(Optional.empty());
        when(users.findByIdForUpdate(missing)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.profile(missing)).isInstanceOf(AuthenticationRequiredException.class);
        assertThatThrownBy(() -> service.update(missing, sessionId, new ProfileEdit(null, null, MOBILE, null, 0L, null)))
                .isInstanceOf(AuthenticationRequiredException.class);

        verify(users).findProfileById(missing);
        verify(users).findByIdForUpdate(missing);
        verifyNoMoreInteractions(users);
    }

    @Test
    void aFutureDhakaDateIsRejectedEvenWhenUtcIsStillThePreviousDay() {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> service.update(user.id(), sessionId, new ProfileEdit(null, null, MOBILE,
                LocalDate.of(2026, 10, 5), 0L, null))).isInstanceOf(InvalidProfileException.class);
        verifyNoInteractions(currentPassword, contactChanges);
    }

    private void assertUnchanged() {
        assertThat(user.fullName()).isNull();
        assertThat(user.email()).isEqualTo("alice@example.test");
        assertThat(user.mobile()).isEqualTo(MOBILE);
        assertThat(user.profileVersion()).isZero();
    }
}
