package bd.mediwish.auth;

import java.util.stream.Stream;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;


import static org.assertj.core.api.Assertions.assertThat;

class PasswordVerifierPolicyTest {
    private static final String LEGACY_VERIFIER =
            "$argon2id$v=19$m=16384,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    @Test
    void acceptsTheLegacyTicket02AndCurrentProfiles() {
        assertThat(PasswordVerifierPolicy.isUsable(LEGACY_VERIFIER)).isTrue();
        assertThat(PasswordVerifierPolicy.isUsable(LEGACY_VERIFIER.replace("m=16384", "m=19456"))).isTrue();
        assertThat(PasswordVerifierPolicy.isUsable(
                Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8().encode("synthetic-verifier-policy-check"))).isTrue();
        assertThat(PasswordVerifierPolicy.isUsable(
                new AuthCoreConfiguration().passwordEncoder().encode("synthetic-verifier-policy-check"))).isTrue();
    }

    /** Ticket 76: written by the libraries in use before the upgrade; stored password hashes must keep matching. */
    @ParameterizedTest
    @Tag("regression")
    @ValueSource(strings = {
            "$argon2id$v=19$m=16384,t=2,p=1$Y2RzV4kfZGHY0mVxpUHGRQ$MyYkp9dpdq6n/WrK/6GkZNt2Xku2YXt9JksQiDD/ayo",
            "$argon2id$v=19$m=19456,t=2,p=1$JdzaM1bOjhSKzptd3y4Ubg$UYQJQfAfBTA5V906Ny9MSPgk1A51n+nogH96hgaG7nQ"})
    void stillMatchesAHashStoredBeforeTheUpgrade(String stored) {
        var encoder = new AuthCoreConfiguration().passwordEncoder();

        assertThat(encoder.matches("synthetic-pre-upgrade-password", stored)).isTrue();
        assertThat(encoder.matches("synthetic-wrong-password", stored)).isFalse();
    }

    /** Ticket 76: the same for Bangla and a surrogate pair, where the byte conversion of the password matters. */
    @Test
    @Tag("regression")
    void stillMatchesANonAsciiPasswordHashedBeforeTheUpgrade() {
        var encoder = new AuthCoreConfiguration().passwordEncoder();
        String stored = "$argon2id$v=19$m=19456,t=2,p=1$SPxOd6RfxYzeHskbPuVlTQ$GAz6w3o3u5ekDk5vqucB3hIRPVrB4fCV8RXB7o+rSp4";

        // Bangla "synthetic", a hyphen and a key emoji (one surrogate pair).
        assertThat(encoder.matches("\u09b8\u09bf\u09a8\u09cd\u09a5\u09c7\u099f\u09bf\u0995-\uD83D\uDD11", stored)).isTrue();
        assertThat(encoder.matches("\u09b8\u09bf\u09a8\u09cd\u09a5\u09c7\u099f\u09bf\u0995-\uD83D\uDD12", stored)).isFalse();
    }

    /** Ticket 76: Bouncy Castle 1.87 throws here; a sign-in or password confirmation must only fail. */
    @Test
    @Tag("regression")
    void answersAPasswordThatIsNotValidUtf16AsAMismatch() {
        var encoder = new AuthCoreConfiguration().passwordEncoder();
        String stored = encoder.encode("synthetic-password");

        assertThat(encoder.matches("\ud800synthetic-password", stored)).isFalse();
        assertThat(encoder.matches("synthetic-password\udc00", stored)).isFalse();
        assertThat(encoder.matches(null, stored)).isFalse();
        assertThat(encoder.matches("synthetic-password", stored)).isTrue();
    }

    static Stream<String> rejected() {
        String hash = "A".repeat(43);
        var shapes = Stream.of("", " ", "not-an-argon2-verifier", "$argon2id$v=19$m=16384,t=2,p=1$bad$bad",
                "$argon2id$v=19$m=16384,t=2,p=1$AAAAAAAAAAA$AAAAAAAAAAA",
                // A salt of the right characters that does not decode, and a short hash after a right salt.
                "$argon2id$v=19$m=16384,t=2,p=1$AAAAA$" + hash,
                "$argon2id$v=19$m=16384,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAA");
        var costs = Stream.of("argon2id>argon2i", "argon2id>argon2d", "v=19>v=16", "m=16384>m=16383", "m=16384>m=16385",
                        "m=16384>m=2147483647", "t=2>t=3", "t=2>t=2147483647", "p=1>p=2", "p=1>p=2048")
                .map(change -> change.split(">"))
                .map(change -> LEGACY_VERIFIER.replace(change[0], change[1]));
        return Stream.concat(shapes, costs);
    }

    @ParameterizedTest
    @MethodSource("rejected")
    void rejectsEveryOtherVerifier(String verifier) {
        assertThat(PasswordVerifierPolicy.isUsable(verifier)).isFalse();
    }
}
