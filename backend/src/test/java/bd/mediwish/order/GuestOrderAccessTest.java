package bd.mediwish.order;

import bd.mediwish.auth.AuthProperties;
import bd.mediwish.testsupport.TestAuthSettings;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.JwtBuilder;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

/** Ticket 30 U-B3: the guest Order access token (D2) and its cookie (D3). */
class GuestOrderAccessTest {
    /** Synthetic 32-byte keys, Base64; never a real secret. */
    static final String SECRET = "c3ludGhldGljLWd1ZXN0LW9yZGVyLWtleS0wMDAwMDE=";
    private static final String OTHER_SECRET = "c3ludGhldGljLWd1ZXN0LW9yZGVyLWtleS0wMDAwMDI=";
    private static final Duration LIFETIME = Duration.ofMinutes(30);
    private final GuestLookupLimiterTest.MutableClock clock =
            new GuestLookupLimiterTest.MutableClock(Instant.parse("2026-12-08T09:00:00Z"));
    private final UUID order = UUID.randomUUID();

    // U-B3
    @Test
    void anIssuedTokenNamesItsOrderAndVersionUntilItExpires() {
        var access = access(true);
        String token = access.issue(order, 3);
        var grant = access.verify(token).orElseThrow();
        assertThat(grant.orderId()).isEqualTo(order);
        assertThat(grant.version()).isEqualTo(3);
        assertThat(grant.toString()).doesNotContain(order.toString(), "3");

        var claims = Jwts.parser().verifyWith(Keys.hmacShaKeyFor(Decoders.BASE64.decode(SECRET)))
                .clock(() -> Date.from(clock.instant())).build().parseSignedClaims(token).getPayload();
        assertThat(claims.getExpiration().toInstant()).isEqualTo(claims.getIssuedAt().toInstant().plus(LIFETIME));
        assertThat(claims.getIssuer()).isEqualTo("medi-wish");
        assertThat(claims.getAudience()).containsExactly("medi-wish-guest-order");
        assertThat(claims.get("typ")).isEqualTo("guest-order+jwt");
        assertThat(claims.getId()).isNull();

        clock.advance(LIFETIME.minusSeconds(1));
        assertThat(access.verify(token)).isPresent();
        clock.advance(Duration.ofSeconds(2));
        assertThat(access.verify(token)).as("expired one second after exp").isEmpty();
    }

    @Test
    void aSignedTokenWithoutExpOrIatOrWithAFutureIatIsRefused() {
        var access = access(true);
        Instant now = clock.instant();
        assertThat(access.verify(token(SECRET, now, now.plus(LIFETIME)).compact())).as("control").isPresent();
        assertThat(access.verify(token(SECRET, now, null).compact())).as("no exp").isEmpty();
        assertThat(access.verify(token(SECRET, null, now.plus(LIFETIME)).compact())).as("no iat").isEmpty();
        assertThat(access.verify(token(SECRET, now.plusSeconds(5), now.plus(LIFETIME)).compact())).as("future iat")
                .isEmpty();
    }

    @Test
    void anotherKeyTypeAudienceOrIssuerIsRefused() {
        var access = access(true);
        Instant now = clock.instant();
        Instant exp = now.plus(LIFETIME);
        assertThat(access.verify(token(OTHER_SECRET, now, exp).compact())).as("other key").isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).claim("typ", "access+jwt").compact())).isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).audience().single("medi-wish-api").compact())).isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).issuer("elsewhere").compact())).isEmpty();
        // An access JWT as the auth codec issues it: access+jwt, audience medi-wish-api, sid and jti.
        String accessJwt = Jwts.builder().issuer("medi-wish").audience().add("medi-wish-api").and()
                .subject(order.toString()).id(UUID.randomUUID().toString()).claim("sid", UUID.randomUUID().toString())
                .claim("typ", "access+jwt").issuedAt(Date.from(now)).expiration(Date.from(exp))
                .signWith(Keys.hmacShaKeyFor(Decoders.BASE64.decode(SECRET)), Jwts.SIG.HS256).compact();
        assertThat(access.verify(accessJwt)).as("access JWT").isEmpty();
        String unsigned = Jwts.builder().issuer("medi-wish").audience().add("medi-wish-guest-order").and()
                .subject(order.toString()).claim("typ", "guest-order+jwt").claim("ver", 1)
                .issuedAt(Date.from(now)).expiration(Date.from(exp)).compact();
        assertThat(access.verify(unsigned)).as("unsigned").isEmpty();
    }

    @Test
    void aMissingOrMalformedSubjectOrVersionIsRefused() {
        var access = access(true);
        Instant now = clock.instant();
        Instant exp = now.plus(LIFETIME);
        assertThat(access.verify(token(SECRET, now, exp).subject(null).compact())).as("no sub").isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).subject("not-a-uuid").compact())).as("bad sub").isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).claim("ver", null).compact())).as("no ver").isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).claim("ver", 0).compact())).as("ver 0").isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).claim("ver", -1).compact())).as("ver -1").isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).claim("ver", "1").compact())).as("text ver").isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).claim("ver", 1.5).compact())).as("fraction ver").isEmpty();
        assertThat(access.verify(token(SECRET, now, exp).claim("ver", 1L << 33).compact())).as("long ver").isEmpty();
        for (String garbage : new String[] {"", "garbage", "a.b.c", null}) {
            assertThat(access.verify(garbage)).isEmpty();
        }
    }

    @Test
    void aLifetimeBelowOneSecondIsRefused() {
        assertThatIllegalStateException().isThrownBy(() -> new GuestOrderAccess(properties(true), clock,
                Duration.ofMillis(999)));
        assertThatIllegalStateException().isThrownBy(() -> new GuestOrderAccess(properties(true), clock, null));
    }

    @Test
    void theCookieIsAnHttpOnlyStrictSessionCookieOnTheGuestOrderPath() {
        String token = access(true).issue(order, 1);
        String secure = access(true).cookie(token).toString();
        assertThat(secure).startsWith("MW_GUEST_ORDER=" + token + ";")
                .contains("Path=/api/guest-orders", "HttpOnly", "SameSite=Strict", "Secure")
                .doesNotContain("Max-Age", "Expires");
        String local = access(false).cookie(token).toString();
        assertThat(local).contains("HttpOnly", "SameSite=Strict").doesNotContain("Secure", "Max-Age");
        assertThat(access(true).cleared().toString()).startsWith("MW_GUEST_ORDER=;")
                .contains("Max-Age=0", "Path=/api/guest-orders", "HttpOnly", "SameSite=Strict", "Secure");
    }

    private GuestOrderAccess access(boolean secure) {
        return new GuestOrderAccess(properties(secure), clock, LIFETIME);
    }

    static AuthProperties properties(boolean secure) {
        var base = TestAuthSettings.properties(secure);
        return new AuthProperties(base.accessTokenLifetime(), base.refreshTokenLifetime(), base.issuer(),
                base.audience(), SECRET, base.cookie(), base.currentPassword());
    }

    private JwtBuilder token(String secret, Instant issuedAt, Instant expiration) {
        return Jwts.builder().issuer("medi-wish").audience().add("medi-wish-guest-order").and()
                .subject(order.toString()).claim("typ", "guest-order+jwt").claim("ver", 1)
                .issuedAt(issuedAt == null ? null : Date.from(issuedAt))
                .expiration(expiration == null ? null : Date.from(expiration))
                .signWith(Keys.hmacShaKeyFor(Decoders.BASE64.decode(secret)), Jwts.SIG.HS256);
    }
}
