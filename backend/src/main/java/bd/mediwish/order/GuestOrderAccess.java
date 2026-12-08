package bd.mediwish.order;

import bd.mediwish.auth.AuthProperties;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.JwtParser;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.Optional;
import java.util.UUID;

/**
 * Derived access to one guest Order (Ticket 30 D2, D3): a stateless HS256 token in the HttpOnly browser-session cookie
 * {@code MW_GUEST_ORDER}, sent only to {@code /api/guest-orders}. It names the Order and its credential version; it is
 * signed, not encrypted. Its own {@code typ} and audience keep it apart from the Bearer access token both ways.
 */
@Component
class GuestOrderAccess {
    static final String COOKIE = "MW_GUEST_ORDER";
    static final String PATH = "/api/guest-orders";
    static final String TYPE = "guest-order+jwt";
    static final String AUDIENCE = "medi-wish-guest-order";

    private final String issuer;
    private final boolean secure;
    private final Clock clock;
    private final Duration lifetime;
    private final SecretKey key;
    private final JwtParser parser;

    /** The Order and credential version a valid token names; its {@code toString()} shows neither. */
    record Grant(UUID orderId, int version) {
        @Override
        public String toString() {
            return "Grant[redacted]";
        }
    }

    GuestOrderAccess(AuthProperties properties, Clock clock,
                     @Value("${app.guest-orders.access-lifetime}") Duration lifetime) {
        if (lifetime == null || lifetime.toSeconds() < 1) {
            throw new IllegalStateException("guest-orders access lifetime must be at least one second");
        }
        this.issuer = properties.issuer();
        this.secure = properties.cookie().secure();
        this.clock = clock;
        this.lifetime = lifetime;
        this.key = signingKey(properties.jwtSecret());
        this.parser = Jwts.parser()
                .verifyWith(key)
                .sig().clear().add(Jwts.SIG.HS256).and()
                .requireIssuer(issuer)
                .requireAudience(AUDIENCE)
                .require("typ", TYPE)
                .clock(() -> Date.from(clock.instant()))
                .build();
    }

    String issue(UUID orderId, int version) {
        Instant issuedAt = clock.instant();
        return Jwts.builder()
                .issuer(issuer)
                .audience().add(AUDIENCE).and()
                .subject(orderId.toString())
                .claim("typ", TYPE)
                .claim("ver", version)
                .issuedAt(Date.from(issuedAt))
                .expiration(Date.from(issuedAt.plus(lifetime)))
                .signWith(key, Jwts.SIG.HS256)
                .compact();
    }

    /** Empty for any token that is not a valid, current grant; the reason is never told apart. */
    Optional<Grant> verify(String token) {
        try {
            Claims claims = parser.parseSignedClaims(token).getPayload();
            Date issuedAt = claims.getIssuedAt();
            // JJWT enforces a present exp without clock skew, but accepts a missing exp and a missing or future iat.
            if (claims.getSubject() == null || claims.getExpiration() == null || issuedAt == null
                    || issuedAt.toInstant().isAfter(clock.instant())
                    || !(claims.get("ver") instanceof Integer version) || version < 1) {
                return Optional.empty();
            }
            return Optional.of(new Grant(UUID.fromString(claims.getSubject()), version));
        } catch (JwtException | IllegalArgumentException invalid) {
            return Optional.empty();
        }
    }

    /** A browser-session cookie: no Max-Age or Expires; the token's own {@code exp} bounds it. */
    ResponseCookie cookie(String token) {
        return base(token).build();
    }

    ResponseCookie cleared() {
        return base("").maxAge(0).build();
    }

    private ResponseCookie.ResponseCookieBuilder base(String value) {
        return ResponseCookie.from(COOKIE, value).httpOnly(true).secure(secure).sameSite("Strict").path(PATH);
    }

    /** As {@code JwtAccessTokenCodec}: the cause is dropped because a decoding message could quote the secret. */
    private static SecretKey signingKey(String secret) {
        try {
            return Keys.hmacShaKeyFor(Decoders.BASE64.decode(secret));
        } catch (JwtException | IllegalArgumentException exception) {
            throw new IllegalStateException("auth JWT secret must be Base64 of at least 32 bytes");
        }
    }
}
