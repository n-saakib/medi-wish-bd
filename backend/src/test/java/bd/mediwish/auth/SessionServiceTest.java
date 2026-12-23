package bd.mediwish.auth;

import bd.mediwish.testsupport.TestAuthSettings;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SessionServiceTest {
    private static final Instant NOW = Instant.parse("2026-09-19T10:00:00Z");
    private static final String PRESENTED = "presented-refresh";

    @Mock UserRepository users;
    @Mock UserSessionRepository sessions;
    @Mock UserSessionRefreshTokenRepository refreshTokens;
    private SessionService service;
    private final User user = new User("alice_1", "01700000000", null, "encoded");

    @BeforeEach
    void setUp() {
        var properties = new AuthProperties(Duration.ofMinutes(15), Duration.ofSeconds(1000), "medi-wish",
                "medi-wish-api", "unused", new AuthProperties.Cookie(true), TestAuthSettings.currentPassword());
        var random = new SecureRandom() {
            @Override
            public void nextBytes(byte[] bytes) {
                Arrays.fill(bytes, (byte) 7);
            }
        };
        service = new SessionService(users, sessions, refreshTokens, properties, Clock.fixed(NOW, ZoneOffset.UTC), random);
    }

    @Test void anEmailOrMobileChangeRevokesOtherSessionsAndKeepsTheRequestingSessionActive() {
        for (var reason : List.of(RevocationReason.EMAIL_CHANGED, RevocationReason.MOBILE_CHANGED)) {
            var kept = session(NOW.plusSeconds(500));
            var other = session(NOW.plusSeconds(500));
            when(sessions.findActiveByUserIdForUpdate(user.id())).thenReturn(List.of(kept, other));
            service.revokeOthersForUser(user.id(), kept.id(), reason);
            assertThat(kept.revoked()).isFalse();
            assertThat(other.revokedReason())
                    .isEqualTo(reason == RevocationReason.EMAIL_CHANGED ? "email-changed" : "mobile-changed");
        }
        verifyNoInteractions(refreshTokens);
    }

    @Test
    void createsGenerationZeroStoringOnlyTheHashOfA32ByteRefreshValue() {
        when(users.findByIdForShare(user.id())).thenReturn(Optional.of(user));
        var created = service.create(user.id(), user.passwordHash());
        var result = created.credential();

        assertThat(created.user()).isSameAs(user);
        // The User is locked before the session is saved.
        var ordered = org.mockito.Mockito.inOrder(users, sessions);
        ordered.verify(users).findByIdForShare(user.id());
        ordered.verify(sessions).save(any(UserSession.class));
        assertThat(result.userId()).isEqualTo(user.id());
        assertThat(result.expiresAt()).isEqualTo(NOW.plusSeconds(1000));
        assertThat(Base64.getUrlDecoder().decode(result.refreshToken())).hasSize(32);
        var saved = savedTokens().getFirst();
        assertThat(saved.generation()).isZero();
        assertThat(saved.tokenHash()).isEqualTo(RefreshTokenHasher.hash(result.refreshToken()));
    }

    @Test
    void aDeletedUserCannotOpenAPasswordSession() {
        when(users.findByIdForShare(user.id())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.create(user.id(), user.passwordHash())).isInstanceOf(AuthenticationRequiredException.class);

        // Nor can a proof of a password that changed while it was being verified.
        when(users.findByIdForShare(user.id())).thenReturn(Optional.of(user));
        assertThatThrownBy(() -> service.create(user.id(), "another-verifier")).isInstanceOf(AuthenticationFailedException.class);
        verifyNoInteractions(sessions, refreshTokens);
    }
    @Test
    void rotationConsumesThePresentedGenerationAndIssuesTheNextForTheRemainingLifetime() {
        var session = session(NOW.plusSeconds(500));
        var current = presented(session);

        var rotated = service.rotate(PRESENTED);

        assertThat(rotated.sessionId()).isEqualTo(session.id());
        assertThat(rotated.expiresAt()).isEqualTo(session.expiresAt());
        assertThat(current.consumed()).isTrue();
        assertThat(savedTokens()).extracting(UserSessionRefreshToken::generation).containsExactly(0L, 1L);
        assertThat(savedTokens().get(1).tokenHash()).isEqualTo(RefreshTokenHasher.hash(rotated.refreshToken()));
    }

    @Test
    void replayingAConsumedGenerationRevokesTheFamily() {
        var session = session(NOW.plusSeconds(500));
        presented(session).consume(NOW.minusSeconds(1));

        assertThatThrownBy(() -> service.rotate(PRESENTED)).isInstanceOf(SessionReplayException.class);
        assertThat(session.revokedReason()).isEqualTo("refresh-replay");
        verify(sessions).save(session);

        // A family already ended by sign-out keeps its first reason.
        var ended = session(NOW.plusSeconds(500));
        ended.revoke(NOW.minusSeconds(1), RevocationReason.LOGOUT);
        presented(ended).consume(NOW.minusSeconds(1));
        assertThatThrownBy(() -> service.rotate(PRESENTED)).isInstanceOf(SessionReplayException.class);
        assertThat(ended.revokedReason()).isEqualTo("logout");
    }

    @Test
    void anUnknownRevokedOrExpiredRefreshIsRejectedWithoutRotating() {
        when(refreshTokens.findByTokenHashForUpdate(RefreshTokenHasher.hash("unknown"))).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.rotate("unknown")).isInstanceOf(AuthenticationRequiredException.class);

        var revoked = session(NOW.plusSeconds(500));
        revoked.revoke(NOW, RevocationReason.LOGOUT);
        presented(revoked);
        assertThatThrownBy(() -> service.rotate(PRESENTED)).isInstanceOf(AuthenticationRequiredException.class);

        presented(session(NOW));
        assertThatThrownBy(() -> service.rotate(PRESENTED)).isInstanceOf(AuthenticationRequiredException.class);

        verify(refreshTokens, never()).save(any());
    }

    @Test
    void revokingByRefreshTokensLocksTheirSessionsByHashAndRevokesEach() {
        // A sign-out without a refresh value queries and locks nothing.
        service.revokeByRefreshTokens(List.of(), RevocationReason.LOGOUT);
        verifyNoInteractions(sessions, refreshTokens);

        var first = session(NOW.plusSeconds(500));
        var second = session(NOW.plusSeconds(500));
        when(sessions.findByRefreshTokenHashesForUpdate(
                List.of(RefreshTokenHasher.hash(PRESENTED), RefreshTokenHasher.hash("unknown"))))
                .thenReturn(List.of(first, second));

        service.revokeByRefreshTokens(List.of(PRESENTED, "unknown"), RevocationReason.LOGOUT);

        assertThat(List.of(first, second)).allSatisfy(session ->
                assertThat(session.revokedReason()).isEqualTo("logout"));
        verify(sessions).save(first);
        verify(sessions).save(second);
        verifyNoInteractions(refreshTokens);
    }

    @ParameterizedTest
    @CsvSource({"USER_UNAVAILABLE, user-unavailable", "ACCOUNT_CLOSED, account-closed"})
    void revokesEveryActiveSessionOfTheUserWithTheReasonCode(RevocationReason reason, String code) {
        var first = session(NOW.plusSeconds(500));
        var second = session(NOW.plusSeconds(500));
        when(sessions.findActiveByUserIdForUpdate(user.id())).thenReturn(List.of(first, second));

        service.revokeAllForUser(user.id(), reason);

        assertThat(List.of(first, second)).allSatisfy(session ->
                assertThat(session.revokedReason()).isEqualTo(code));
        var saved = ArgumentCaptor.forClass(UserSession.class);
        verify(sessions, times(2)).save(saved.capture());
        assertThat(saved.getAllValues()).containsExactly(first, second);
    }

    @Test
    void revokingOneSessionByIdRecordsTheTimeAndReasonAndAnUnknownIdWritesNothing() {
        UUID unknown = UUID.randomUUID();
        when(sessions.findByIdForUpdate(unknown)).thenReturn(Optional.empty());
        service.revoke(unknown, RevocationReason.USER_UNAVAILABLE);
        verify(sessions, never()).save(any());

        var session = session(NOW.plusSeconds(500));
        when(sessions.findByIdForUpdate(session.id())).thenReturn(Optional.of(session));

        service.revoke(session.id(), RevocationReason.USER_UNAVAILABLE);

        assertThat(ReflectionTestUtils.getField(session, "revokedAt")).isEqualTo(NOW);
        assertThat(session.revokedReason()).isEqualTo("user-unavailable");
        verify(sessions).save(session);
    }

    @Test
    void anActiveSessionMustBelongToTheTokenUserAndBeUnrevokedAndUnexpired() {
        var active = session(NOW.plusSeconds(1));
        var revoked = session(NOW.plusSeconds(500));
        revoked.revoke(NOW, RevocationReason.LOGOUT);
        var expired = session(NOW);
        for (var session : List.of(active, revoked, expired)) {
            when(sessions.findById(session.id())).thenReturn(Optional.of(session));
        }

        service.requireActive(active.id(), user.id(), NOW);
        for (var rejected : List.of(
                (Runnable) () -> service.requireActive(active.id(), UUID.randomUUID(), NOW),
                () -> service.requireActive(revoked.id(), user.id(), NOW),
                () -> service.requireActive(expired.id(), user.id(), NOW),
                () -> service.requireActive(UUID.randomUUID(), user.id(), NOW))) {
            assertThatThrownBy(rejected::run).isInstanceOf(AuthenticationRequiredException.class);
        }
    }

    private UserSession session(Instant expiresAt) {
        return new UserSession(UUID.randomUUID(), user, NOW.minusSeconds(100), expiresAt);
    }

    private UserSessionRefreshToken presented(UserSession session) {
        var token = new UserSessionRefreshToken(UUID.randomUUID(), session, 0, RefreshTokenHasher.hash(PRESENTED),
                NOW.minusSeconds(100), session.expiresAt());
        when(refreshTokens.findByTokenHashForUpdate(token.tokenHash())).thenReturn(Optional.of(token));
        when(sessions.findByIdForUpdate(session.id())).thenReturn(Optional.of(session));
        return token;
    }

    private List<UserSessionRefreshToken> savedTokens() {
        var saved = ArgumentCaptor.forClass(UserSessionRefreshToken.class);
        verify(refreshTokens, org.mockito.Mockito.atLeastOnce()).save(saved.capture());
        return saved.getAllValues();
    }
}
