package bd.mediwish.user;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class UserIdentifierNormalizerTest {
    private final UserIdentifierNormalizer normalizer = new UserIdentifierNormalizer();

    @Test
    void appliesTheLockedUsernameMobileAndEmailRules() {
        var normalized = normalizer.normalize("  Alice_1 ");

        assertThat(normalized.username()).isEqualTo("alice_1");
        assertThat(normalized.mobile()).isEqualTo("Alice_1");
        assertThat(normalized.email()).isEqualTo("alice_1");
        assertThat(normalizer.mobile(" +880 1700 ")).isEqualTo("+880 1700");
        assertThat(normalizer.email("  Alice@Example.COM ")).isEqualTo("alice@example.com");
        assertThat(normalizer.email("   ")).isNull();
    }

    /**
     * Ticket 65 U-B8: the mobile, and the mobile candidate of a sign-in identifier, maps Bengali digits to 0-9; a
     * username and an email are never rewritten.
     */
    @Test
    void aSignInIdentifierMapsOnlyItsMobileCandidate() {
        String typed = "\u09E6\u09E7\u09ED\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE";
        var normalized = normalizer.normalize(typed);

        assertThat(normalized.mobile()).isEqualTo("01712345678");
        assertThat(normalized.username()).isEqualTo(typed);
        assertThat(normalized.email()).isEqualTo(typed);
        assertThat(normalizer.username("User\u09E7")).isEqualTo("user\u09E7");
        assertThat(normalizer.email("A\u09E7@Example.COM")).isEqualTo("a\u09E7@example.com");

        assertThat(normalizer.mobile(typed)).isEqualTo("01712345678");
        assertThat(normalizer.mobile("  " + typed + " ")).isEqualTo("01712345678");
        assertThat(normalizer.mobile("01712345678")).isEqualTo("01712345678");
        assertThat(normalizer.mobile(null)).isEmpty();
        // Other Bengali characters are not touched.
        assertThat(normalizer.mobile("\u09E7\u0985")).isEqualTo("1\u0985");
    }

    /** Ticket 77: spellings that may name one account share one attempt-limit key. */
    @Test
    void theSignInKeyFoldsCaseSpacesBengaliDigitsAndLettersThatEmailLookupMayMatch() {
        assertThat(normalizer.signInKey("  Alice@Example.COM ")).isEqualTo("ALICE@EXAMPLE.COM");
        assertThat(normalizer.signInKey(" \u09E6\u09E7\u09ED\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE"))
                .isEqualTo("01712345678");
        // The long s and the dotless i upper-case to S and I; the Kelvin sign lower-cases to k.
        assertThat(normalizer.signInKey("\u017Fam\u0131\u212A")).isEqualTo("SAMIK");
        // Both sharp s letters: the capital one reaches SS only when it is lower-cased first.
        assertThat(normalizer.signInKey("bo\u00DF")).isEqualTo("BOSS");
        assertThat(normalizer.signInKey("bo\u1E9E")).isEqualTo("BOSS");
        assertThat(normalizer.signInKey("x".repeat(321))).isEqualTo("X".repeat(320));
        // Upper-casing lengthens a sharp s; the cut comes after it.
        assertThat(normalizer.signInKey("\u00DF".repeat(320))).isEqualTo("S".repeat(320));
    }
}
