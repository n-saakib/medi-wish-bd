package bd.mediwish.auth;

import bd.mediwish.user.User;
import bd.mediwish.user.UserIdentifierNormalizer;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AuthenticationServiceTest {
    private static final String VALID_VERIFIER =
            "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    private static final String DUMMY_VERIFIER = "dummy-verifier";

    private static final Instant NOW = Instant.parse("2026-09-27T10:00:00Z");
    private static final String CLIENT = "192.0.2.1";

    @Mock UserRepository users;
    @Mock PasswordEncoder passwords;
    @Mock SessionService sessions;
    @Mock AccessTokenCodec accessTokens;
    // One slot per identifier and address, so whether an attempt gave it back shows in the next one.
    private final PublicAuthLimiter limits = new PublicAuthLimiter(Clock.fixed(NOW, ZoneOffset.UTC),
            Duration.ofMinutes(10), 1, 100, 100, 100);
    private AuthenticationService service;

    @BeforeEach
    void setUp() {
        when(passwords.encode(anyString())).thenReturn(DUMMY_VERIFIER);
        service = service(passwords);
    }

    private AuthenticationService service(PasswordEncoder encoder) {
        return new AuthenticationService(users, encoder, new UserIdentifierNormalizer(), sessions, accessTokens,
                Clock.fixed(NOW, ZoneOffset.UTC), limits);
    }

    @ParameterizedTest
    @EnumSource(value = UserRole.class, names = {"CUSTOMER", "ADMIN"})
    void signsInTheOneUserAnIdentifierNamesAndReturnsItsProfile(UserRole role) {
        var user = new User("alice_1", "01700000000", "alice@example.com", VALID_VERIFIER);
        user.replaceRole(role);
        var session = new SessionService.SessionCredential(user.id(), UUID.randomUUID(), "raw-refresh",
                NOW.plus(Duration.ofDays(30)));
        lookups(" Alice@Example.COM ", null, null, user);
        when(passwords.matches("correct-password", VALID_VERIFIER)).thenReturn(true);
        when(sessions.create(user.id(), VALID_VERIFIER)).thenReturn(new SessionService.PasswordSession(user, session));
        when(accessTokens.issue(user.id(), session.sessionId())).thenReturn(new AccessTokenCodec.IssuedAccessToken("access", 900));

        var result = service.signIn(" Alice@Example.COM ", "correct-password", CLIENT);

        // Staff get the same full session and access lifetime as Customers.
        assertThat(result).isEqualTo(new AuthenticationService.AuthenticatedSession("access", 900, "raw-refresh",
                NOW.plus(Duration.ofDays(30)), new UserProfile("alice_1", "01700000000", "alice@example.com", role)));
    }

    @Test
    void theReportedAccessLifetimeNeverOutlivesTheSession() {
        var user = new User("alice_1", "01700000000", null, VALID_VERIFIER);
        var session = new SessionService.SessionCredential(user.id(), UUID.randomUUID(), "raw-refresh",
                NOW.plusSeconds(120));
        lookups("alice_1", user, null, null);
        when(passwords.matches("correct-password", VALID_VERIFIER)).thenReturn(true);
        when(sessions.create(user.id(), VALID_VERIFIER)).thenReturn(new SessionService.PasswordSession(user, session));
        when(accessTokens.issue(user.id(), session.sessionId())).thenReturn(new AccessTokenCodec.IssuedAccessToken("access", 900));

        assertThat(service.signIn("alice_1", "correct-password", CLIENT).expiresIn()).isEqualTo(120);
    }

    @Test
    void signInIssuesFromTheUserReadUnderTheSessionLockInsteadOfThePasswordLookup() {
        var unlocked = new User("changed_role", "01700000000", null, VALID_VERIFIER);
        var locked = spy(unlocked);
        when(locked.mobile()).thenReturn("01900000000");
        lookups("changed_role", unlocked, null, null);
        when(passwords.matches("correct-password", VALID_VERIFIER)).thenReturn(true);
        var credential = new SessionService.SessionCredential(unlocked.id(), UUID.randomUUID(), "refresh",
                NOW.plus(Duration.ofDays(30)));
        when(sessions.create(unlocked.id(), VALID_VERIFIER)).thenReturn(new SessionService.PasswordSession(locked, credential));
        when(accessTokens.issue(unlocked.id(), credential.sessionId()))
                .thenReturn(new AccessTokenCodec.IssuedAccessToken("access", 900));
        assertThat(service.signIn("changed_role", "correct-password", CLIENT).user().mobile()).isEqualTo("01900000000");
    }
    @Test
    void aWrongPasswordFailsWithoutASession() {
        var user = new User("alice_1", "01700000000", null, VALID_VERIFIER);
        lookups("alice_1", user, null, null);

        assertThatThrownBy(() -> service.signIn("alice_1", "wrong-password", CLIENT))
                .isInstanceOf(AuthenticationFailedException.class);
        verify(passwords).matches("wrong-password", VALID_VERIFIER);
        verifyNoInteractions(sessions, accessTokens);
        assertSlotKept("alice_1");
    }

    @ParameterizedTest
    @ValueSource(strings = {"unknown", "two users", "blank", "unusable verifier"})
    void anIdentifierThatNamesNoUsableUserIsComparedAgainstTheDummyVerifier(String account) {
        String identifier = switch (account) {
            case "unknown" -> {
                lookups("missing", null, null, null);
                yield "missing";
            }
            case "two users" -> {
                // A legacy username from before the letter rule equals another User's mobile: neither may win.
                lookups("01700000000", new User("01700000000", "01800000000", null, VALID_VERIFIER),
                        new User("bob_1", "01700000000", null, VALID_VERIFIER), null);
                yield "01700000000";
            }
            case "blank" -> {
                when(users.findByUsername("")).thenReturn(Optional.empty());
                when(users.findByMobile("")).thenReturn(Optional.empty());
                yield "   ";
            }
            default -> {
                lookups("alice_1", new User("alice_1", "01700000000", null, "not-an-argon2-verifier"), null, null);
                yield "alice_1";
            }
        };

        assertThatThrownBy(() -> service.signIn(identifier, "candidate-password", CLIENT))
                .isInstanceOf(AuthenticationFailedException.class);
        assertSlotKept(identifier);

        // A blank identifier never looks up a missing email.
        if (account.equals("blank")) verify(users, never()).findByEmailIgnoreCase(any());
        // One comparison, against the dummy: no stored verifier of these accounts is ever hashed.
        verify(passwords).matches(any(), anyString());
        verify(passwords).matches("candidate-password", DUMMY_VERIFIER);
        verifyNoInteractions(sessions, accessTokens);
    }

    @Test
    void theDummyVerifierIsGeneratedAtStartupWithTheProductionEncoder() {
        PasswordEncoder production = spy(new AuthCoreConfiguration().passwordEncoder());
        lookups("missing", null, null, null);

        var realService = service(production);
        assertThatThrownBy(() -> realService.signIn("missing", "candidate-password", CLIENT))
                .isInstanceOf(AuthenticationFailedException.class);

        var verifier = ArgumentCaptor.forClass(String.class);
        verify(production).matches(eq("candidate-password"), verifier.capture());
        assertThat(verifier.getValue()).startsWith("$argon2id$v=19$m=19456,t=2,p=1$");
        assertThat(PasswordVerifierPolicy.isUsable(verifier.getValue())).isTrue();
    }

    @Test
    void aRefusedSignInReadsAndHashesNothingEvenWithTheRightPassword() {
        limits.signIn("alice_1", CLIENT);

        assertThatThrownBy(() -> service.signIn(" Alice_1 ", "correct-password", CLIENT))
                .isInstanceOf(TooManyAttemptsException.class);

        verify(passwords, never()).matches(any(), anyString());
        verifyNoInteractions(users, sessions, accessTokens);
    }

    @Test
    void aSuccessfulSignInGivesItsSlotBack() {
        var user = new User("alice_1", "01700000000", null, VALID_VERIFIER);
        var session = new SessionService.SessionCredential(user.id(), UUID.randomUUID(), "raw-refresh",
                NOW.plus(Duration.ofDays(30)));
        lookups("alice_1", user, null, null);
        when(passwords.matches("correct-password", VALID_VERIFIER)).thenReturn(true);
        when(sessions.create(user.id(), VALID_VERIFIER)).thenReturn(new SessionService.PasswordSession(user, session));
        when(accessTokens.issue(user.id(), session.sessionId()))
                .thenReturn(new AccessTokenCodec.IssuedAccessToken("access", 900));

        service.signIn("alice_1", "correct-password", CLIENT);

        assertSlotReturned("alice_1");
    }

    @Test
    void aPasswordComparisonThatDoesNotFinishKeepsTheSlot() {
        lookups("alice_1", new User("alice_1", "01700000000", null, VALID_VERIFIER), null, null);
        when(passwords.matches("correct-password", VALID_VERIFIER)).thenThrow(new OutOfMemoryError("synthetic"));

        assertThatThrownBy(() -> service.signIn("alice_1", "correct-password", CLIENT))
                .isInstanceOf(OutOfMemoryError.class);

        assertSlotKept("alice_1");
    }

    @Test
    void aFailureBeforeTheComparisonGivesTheSlotBack() {
        when(users.findByUsername("alice_1")).thenThrow(new DataAccessResourceFailureException("synthetic"));

        assertThatThrownBy(() -> service.signIn("alice_1", "correct-password", CLIENT))
                .isInstanceOf(DataAccessResourceFailureException.class);

        assertSlotReturned("alice_1");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void afterARightPasswordOnlyACredentialFailureKeepsTheSlot(boolean credentialFailure) {
        var user = new User("alice_1", "01700000000", null, VALID_VERIFIER);
        var failure = credentialFailure ? new AuthenticationFailedException()
                : new DataAccessResourceFailureException("synthetic");
        lookups("alice_1", user, null, null);
        when(passwords.matches("correct-password", VALID_VERIFIER)).thenReturn(true);
        when(sessions.create(user.id(), VALID_VERIFIER)).thenThrow(failure);

        assertThatThrownBy(() -> service.signIn("alice_1", "correct-password", CLIENT)).isSameAs(failure);

        // A verifier changed during the sign-in is a failed credential; a database failure is not.
        if (credentialFailure) assertSlotKept("alice_1");
        else assertSlotReturned("alice_1");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "not-an-argon2-verifier"})
    void refreshRevokesTheRotatedSessionWhenTheUserCanNoLongerSignIn(String passwordHash) {
        UUID userId = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        when(sessions.rotate("presented-refresh"))
                .thenReturn(new SessionService.SessionCredential(userId, sessionId, "next-refresh", Instant.MAX));
        when(users.findById(userId)).thenReturn(Optional.of(new User("alice_1", "01700000000", null, passwordHash)));

        assertThatThrownBy(() -> service.refresh("presented-refresh")).isInstanceOf(AuthenticationRequiredException.class);

        verify(sessions).revoke(sessionId, RevocationReason.USER_UNAVAILABLE);
        verifyNoInteractions(accessTokens);
    }

    @Test
    void refreshIssuesAnAccessTokenForTheRotatedSession() {
        var user = new User("alice_1", "01700000000", null, VALID_VERIFIER);
        UUID sessionId = UUID.randomUUID();
        when(sessions.rotate("presented-refresh"))
                .thenReturn(new SessionService.SessionCredential(user.id(), sessionId, "next-refresh", Instant.MAX));
        when(users.findById(user.id())).thenReturn(Optional.of(user));
        when(accessTokens.issue(user.id(), sessionId)).thenReturn(new AccessTokenCodec.IssuedAccessToken("access", 900));

        var result = service.refresh("presented-refresh");

        assertThat(result.accessToken()).isEqualTo("access");
        assertThat(result.refreshToken()).isEqualTo("next-refresh");
        verify(sessions, never()).revoke(any(), any());
    }

    @Test
    void logoutRevokesTheSessionsOfEveryPresentedCookie() {
        service.logout(List.of("refresh-z", "refresh-a"));

        verify(sessions).revokeByRefreshTokens(List.of("refresh-z", "refresh-a"), RevocationReason.LOGOUT);
        verifyNoMoreInteractions(sessions);
    }

    private void assertSlotKept(String identifier) {
        assertThatThrownBy(() -> takeSlot(identifier)).isInstanceOf(TooManyAttemptsException.class);
    }

    private void assertSlotReturned(String identifier) {
        assertThatCode(() -> takeSlot(identifier)).doesNotThrowAnyException();
    }

    private void takeSlot(String identifier) {
        limits.signIn(new UserIdentifierNormalizer().signInKey(identifier), CLIENT);
    }

    private void lookups(String identifier, User byUsername, User byMobile, User byEmail) {
        String normalized = identifier.trim().toLowerCase(java.util.Locale.ROOT);
        when(users.findByUsername(normalized)).thenReturn(Optional.ofNullable(byUsername));
        when(users.findByMobile(identifier.trim())).thenReturn(Optional.ofNullable(byMobile));
        when(users.findByEmailIgnoreCase(normalized)).thenReturn(Optional.ofNullable(byEmail));
    }
}
