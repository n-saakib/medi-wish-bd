package bd.mediwish.auth;

import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.util.Set;
import java.util.UUID;

/**
 * Resolves an access token to its current User: the session must be active and the role is read now, so the granted
 * authority follows every role change at once.
 */
@Service
public class CurrentUserAuthentication {
    private final AccessTokenCodec accessTokens;
    private final SessionService sessions;
    private final UserRepository users;
    private final Clock clock;

    CurrentUserAuthentication(AccessTokenCodec accessTokens, SessionService sessions,
                              UserRepository users, Clock clock) {
        this.accessTokens = accessTokens;
        this.sessions = sessions;
        this.users = users;
        this.clock = clock;
    }

    /** The User share lock keeps the role read coherent with the session check until authentication returns. */
    @Transactional
    public CurrentUser authenticate(String accessToken) {
        var claims = accessTokens.verify(accessToken);
        var user = users.findByIdForShare(claims.userId())
                .filter(candidate -> PasswordVerifierPolicy.isUsable(candidate.passwordHash()))
                .orElseThrow(AuthenticationRequiredException::new);
        sessions.requireActive(claims.sessionId(), claims.userId(), clock.instant());
        return new CurrentUser(user.id(), claims.sessionId(), UserProfile.from(user), user.roles(),
                StaffAccessPolicy.authorities(user.role()));
    }

    /** The request's principal; {@code authorities} is what Spring Security checks. */
    public record CurrentUser(UUID userId, UUID sessionId, UserProfile profile, Set<UserRole> roles,
                              Set<String> authorities) {
        public CurrentUser {
            roles = Set.copyOf(roles);
            authorities = Set.copyOf(authorities);
        }
    }
}
