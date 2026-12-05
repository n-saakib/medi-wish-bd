package bd.mediwish.auth;

import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

@Service
class SessionService {
    private static final int REFRESH_RANDOM_BYTES = 32;

    private final UserRepository users;
    private final UserSessionRepository sessions;
    private final UserSessionRefreshTokenRepository refreshTokens;
    private final AuthProperties properties;
    private final Clock clock;
    private final SecureRandom random;

    SessionService(UserRepository users, UserSessionRepository sessions, UserSessionRefreshTokenRepository refreshTokens,
                   AuthProperties properties, Clock clock, SecureRandom random) {
        this.users = users;
        this.sessions = sessions;
        this.refreshTokens = refreshTokens;
        this.properties = properties;
        this.clock = clock;
        this.random = random;
    }

    /** Lock the current User and reject a password proof whose verifier changed meanwhile, before opening a session. */
    @Transactional
    PasswordSession create(UUID userId, String verifiedPasswordHash) {
        User user = users.findByIdForShare(userId).orElseThrow(AuthenticationRequiredException::new);
        if (!verifiedPasswordHash.equals(user.passwordHash())) throw new AuthenticationFailedException();
        Instant now = clock.instant();
        var credential = persist(new UserSession(UUID.randomUUID(), user, now,
                now.plus(properties.refreshTokenLifetime())), now);
        return new PasswordSession(user, credential);
    }

    private SessionCredential persist(UserSession session, Instant now) {
        String rawToken = generateRefreshToken();
        sessions.save(session);
        refreshTokens.save(new UserSessionRefreshToken(UUID.randomUUID(), session, 0L,
                RefreshTokenHasher.hash(rawToken), now, session.expiresAt()));
        return credential(session, rawToken);
    }

    @Transactional(noRollbackFor = SessionReplayException.class)
    SessionCredential rotate(String presentedToken) {
        UserSessionRefreshToken current = refreshTokens.findByTokenHashForUpdate(RefreshTokenHasher.hash(presentedToken))
                .orElseThrow(AuthenticationRequiredException::new);
        UserSession session = sessions.findByIdForUpdate(current.sessionId())
                .orElseThrow(AuthenticationRequiredException::new);
        Instant now = clock.instant();
        if (current.consumed()) {
            session.revoke(now, RevocationReason.REFRESH_REPLAY);
            sessions.save(session);
            throw new SessionReplayException();
        }
        if (session.revoked() || !session.expiresAt().isAfter(now) || !current.expiresAt().isAfter(now)) {
            throw new AuthenticationRequiredException();
        }
        current.consume(now);
        session.touch(now);
        String nextRawToken = generateRefreshToken();
        refreshTokens.save(current);
        refreshTokens.save(new UserSessionRefreshToken(UUID.randomUUID(), session, current.generation() + 1,
                RefreshTokenHasher.hash(nextRawToken), now, session.expiresAt()));
        return credential(session, nextRawToken);
    }

    /** Revokes the sessions of the presented refresh tokens; the lock query keeps it from deadlocking with a refresh. */
    @Transactional
    void revokeByRefreshTokens(List<String> presentedTokens, RevocationReason reason) {
        if (presentedTokens.isEmpty()) return;
        revokeAll(sessions.findByRefreshTokenHashesForUpdate(
                presentedTokens.stream().map(RefreshTokenHasher::hash).toList()), reason);
    }

    @Transactional
    void revoke(UUID sessionId, RevocationReason reason) {
        sessions.findByIdForUpdate(sessionId).ifPresent(session -> {
            session.revoke(clock.instant(), reason);
            sessions.save(session);
        });
    }

    /**
     * Revokes every active session of a User; for first-Admin provisioning, role changes, account-recovery completion
     * and later account closure.
     */
    @Transactional
    void revokeAllForUser(UUID userId, RevocationReason reason) {
        revokeAll(sessions.findActiveByUserIdForUpdate(userId), reason);
    }

    /** The User is already locked by the email or mobile change; keep the requesting session active. */
    @Transactional
    void revokeOthersForUser(UUID userId, UUID keepSessionId, RevocationReason reason) {
        revokeAll(sessions.findActiveByUserIdForUpdate(userId).stream()
                .filter(session -> !session.id().equals(keepSessionId)).toList(), reason);
    }

    /** Passes only when the session belongs to the User and is neither revoked nor expired. */
    @Transactional(readOnly = true)
    void requireActive(UUID sessionId, UUID userId, Instant at) {
        UserSession session = sessions.findById(sessionId).orElseThrow(AuthenticationRequiredException::new);
        if (!userId.equals(session.user().id()) || session.revoked() || !session.expiresAt().isAfter(at)) {
            throw new AuthenticationRequiredException();
        }
    }

    private void revokeAll(List<UserSession> lockedSessions, RevocationReason reason) {
        Instant now = clock.instant();
        lockedSessions.forEach(session -> {
            session.revoke(now, reason);
            sessions.save(session);
        });
    }

    private String generateRefreshToken() {
        byte[] bytes = new byte[REFRESH_RANDOM_BYTES];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static SessionCredential credential(UserSession session, String rawToken) {
        return new SessionCredential(session.user().id(), session.id(), rawToken, session.expiresAt());
    }

    record PasswordSession(User user, SessionCredential credential) {}

    record SessionCredential(UUID userId, UUID sessionId, String refreshToken, Instant expiresAt) {}
}
