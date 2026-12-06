package bd.mediwish.order;

import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;

import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 25 U-B10 and U-B11: guest password format, canonical form and Argon2 verifier (E14). */
class GuestPasswordsTest {

    // U-B10
    @Test
    void passwordsHaveTwelveCrockfordSymbolsInThreeGroups() {
        var random = new Random(25);
        for (int i = 0; i < 500; i++) {
            String password = GuestPasswords.generate(random);
            assertThat(password).matches(GuestPasswords.FORMAT).doesNotContain("I", "L", "O", "U");
        }
        assertThat(GuestPasswords.generate(new Random(1))).isNotEqualTo(GuestPasswords.generate(new Random(2)));
    }

    // U-B11
    @Test
    void theVerifierMatchesTheCanonicalFormOnly() {
        assertThat(GuestPasswords.canonical("h4f7-pq2m-x9qz")).isEqualTo("H4F7PQ2MX9QZ");
        assertThat(GuestPasswords.canonical("H4F7-PQ2M-X9QZ")).isEqualTo("H4F7PQ2MX9QZ");
        var encoder = new Argon2PasswordEncoder(16, 32, 1, 19_456, 2);
        String shown = GuestPasswords.generate(new Random(25));
        String verifier = encoder.encode(GuestPasswords.canonical(shown));
        assertThat(verifier).startsWith("$argon2id$").doesNotContain(shown, GuestPasswords.canonical(shown));
        assertThat(encoder.matches(GuestPasswords.canonical(shown), verifier)).isTrue();
        assertThat(encoder.matches(GuestPasswords.canonical(shown.toLowerCase()), verifier)).isTrue();
        char last = shown.charAt(shown.length() - 1);
        String oneSymbolChanged = shown.substring(0, shown.length() - 1) + (last == '0' ? '1' : '0');
        assertThat(encoder.matches(GuestPasswords.canonical(oneSymbolChanged), verifier)).isFalse();
    }
}
