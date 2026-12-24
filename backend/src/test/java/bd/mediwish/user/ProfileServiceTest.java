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

    @ParameterizedTest(name = "email {0} to {1}, mobile {2}")
    @CsvSource(value = {
            "NULL, new@example.test, 01700000000, false",
            "alice@example.test, new@example.test, 01700000000, false",
            "alice@example.test, NULL, 01700000000, false",
            // Both contacts together: one confirmation, both reported.
            "alice@example.test, new@example.test, 01800000000, true"}, nullValues = "NULL")
    void settingChangingOrClearingEmailConfirmsThePasswordAndKeepsOnlyTheSavingSession(String oldEmail, String newEmail,
            String newMobile, boolean mobileChanged) {
        user.updateProfile(null, MOBILE, oldEmail, null);
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        ProfileView saved = service.update(user.id(), sessionId,
                new ProfileEdit(null, newEmail, newMobile, null, 0L, "  current-secret  "));

        assertThat(saved.email()).isEqualTo(newEmail);
        assertThat(saved.mobile()).isEqualTo(newMobile);
        assertThat(saved.version()).isOne();
        verify(currentPassword).confirm(user, "  current-secret  ");
        verify(contactChanges).changed(user.id(), true, mobileChanged, sessionId);
    }

    @ParameterizedTest(name = "name {0}, date of birth {1}, mobile '{2}'")
    @CsvSource(value = {
            "New Name, 1990-05-01, 01700000000",
            // The same mobile with spaces around it is no change.
            "Alice, NULL, '  01700000000  '"}, nullValues = "NULL")
    void aNameAndDateOfBirthSaveNeedsNoPasswordAndRevokesNothing(String name, LocalDate dateOfBirth, String mobile) {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));

        ProfileView saved = service.update(user.id(), sessionId,
                new ProfileEdit(name, user.email(), mobile, dateOfBirth, 0L, null));

        assertThat(saved.fullName()).isEqualTo(name);
        assertThat(saved.dateOfBirth()).isEqualTo(dateOfBirth);
        assertThat(saved.mobile()).isEqualTo(MOBILE);
        assertThat(saved.version()).isOne();
        verify(contactChanges).changed(user.id(), false, false, sessionId);

        // A change of the date of birth alone is stored too.
        ProfileView again = service.update(user.id(), sessionId,
                new ProfileEdit(name, user.email(), mobile, LocalDate.of(1992, 3, 4), 1L, null));

        assertThat(again.dateOfBirth()).isEqualTo(LocalDate.of(1992, 3, 4));
        assertThat(user.dateOfBirth()).isEqualTo(LocalDate.of(1992, 3, 4));
        assertThat(again.version()).isEqualTo(2);
        verify(contactChanges, times(2)).changed(user.id(), false, false, sessionId);

        // A blank name and no date of birth clear the stored values.
        ProfileView cleared = service.update(user.id(), sessionId,
                new ProfileEdit("   ", user.email(), mobile, null, 2L, null));

        assertThat(cleared.fullName()).isNull();
        assertThat(cleared.dateOfBirth()).isNull();
        assertThat(user.fullName()).isNull();
        assertThat(user.dateOfBirth()).isNull();
        assertThat(cleared.version()).isEqualTo(3);
        verifyNoInteractions(currentPassword);
        verify(users, never()).existsByMobileAndIdNot(any(), any());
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

    @ParameterizedTest(name = "{0} password, {1} change")
    @CsvSource({"wrong, mobile", "missing, email", "missing, mobile"})
    void aWrongOrMissingPasswordRefusesAContactChangeBeforeOwnershipOrMutation(String password, String change) {
        String sent = password.equals("missing") ? null : "wrong-secret";
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        doThrow(new CurrentPasswordInvalidException()).when(currentPassword).confirm(user, sent);
        var edit = change.equals("email")
                ? new ProfileEdit("Changed Name", "new@example.test", MOBILE, null, 0L, sent)
                : new ProfileEdit("Changed Name", user.email(), NEW_MOBILE, null, 0L, sent);

        assertThatThrownBy(() -> service.update(user.id(), sessionId, edit))
                .isInstanceOf(CurrentPasswordInvalidException.class);

        assertUnchanged();
        verify(users, never()).existsByEmailIgnoreCaseAndIdNot(any(), any());
        verify(users, never()).existsByMobileAndIdNot(any(), any());
        verifyNoInteractions(contactChanges);
    }

    @ParameterizedTest
    @CsvSource({"mobile", "email"})
    void aTakenMobileOrEmailIsRefusedAfterThePasswordWithoutChangingTheProfile(String taken) {
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        ProfileEdit edit;
        if (taken.equals("mobile")) {
            when(users.existsByMobileAndIdNot(NEW_MOBILE, user.id())).thenReturn(true);
            edit = new ProfileEdit(null, user.email(), NEW_MOBILE, null, 0L, "current-secret");
        } else {
            when(users.existsByEmailIgnoreCaseAndIdNot("taken@example.test", user.id())).thenReturn(true);
            edit = new ProfileEdit(null, "taken@example.test", MOBILE, null, 0L, "current-secret");
        }

        assertThatThrownBy(() -> service.update(user.id(), sessionId, edit))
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

    @ParameterizedTest
    @CsvSource({"mobile change", "name only"})
    void aStaleSaveIsRefusedBeforeThePasswordAndOwnershipChecks(String change) {
        user.bumpProfileVersion();
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        var edit = change.equals("name only")
                ? new ProfileEdit("Stale", user.email(), MOBILE, null, 0L, null)
                : new ProfileEdit(null, user.email(), NEW_MOBILE, null, 0L, "current-secret");

        assertThatThrownBy(() -> service.update(user.id(), sessionId, edit))
                .isInstanceOf(StaleUpdateException.class);

        assertThat(user.fullName()).isNull();
        assertThat(user.email()).isEqualTo("alice@example.test");
        assertThat(user.mobile()).isEqualTo(MOBILE);
        assertThat(user.profileVersion()).isOne();
        verify(users, never()).existsByEmailIgnoreCaseAndIdNot(any(), any());
        verify(users, never()).existsByMobileAndIdNot(any(), any());
        verifyNoInteractions(currentPassword, contactChanges);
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
    void aCallerReadsTheirOwnProfileAndAMissingCallerCannotReadOrUpdateOne() {
        ProfileView own = ProfileView.from(user);
        when(users.findProfileById(user.id())).thenReturn(Optional.of(own));
        assertThat(service.profile(user.id())).isEqualTo(own);

        UUID missing = UUID.randomUUID();
        when(users.findProfileById(missing)).thenReturn(Optional.empty());
        when(users.findByIdForUpdate(missing)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.profile(missing)).isInstanceOf(AuthenticationRequiredException.class);
        assertThatThrownBy(() -> service.update(missing, sessionId, new ProfileEdit(null, null, MOBILE, null, 0L, null)))
                .isInstanceOf(AuthenticationRequiredException.class);

        verify(users).findProfileById(user.id());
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
