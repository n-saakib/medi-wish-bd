package bd.mediwish.user;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class IdentifierFormatsTest {
    @Test
    void identifiersOfDifferentKindsCannotShareAValue() {
        assertThat(IdentifierFormats.isUsername("alice_1")).isTrue();
        assertThat(IdentifierFormats.isMobile("01700000000")).isTrue();
        assertThat(IdentifierFormats.isEmail("alice@example.test")).isTrue();
        for (String value : new String[]{"alice_1", "01700000000", "alice@example.test"}) {
            int matchingKinds = (IdentifierFormats.isUsername(value) ? 1 : 0)
                    + (IdentifierFormats.isMobile(value) ? 1 : 0)
                    + (IdentifierFormats.isEmail(value) ? 1 : 0);
            assertThat(matchingKinds).isEqualTo(1);
        }
    }

    @Test
    void usernamesAndMobilesFollowTheirFormats() {
        for (String value : new String[]{"abc", "a".repeat(20), "a12", "12a", "1.a", "01700000000x"}) {
            assertThat(IdentifierFormats.isUsername(value)).as(value).isTrue();
        }
        // A username needs a letter, so it can never equal a digits-only mobile.
        for (String value : new String[]{"ab", "a".repeat(21), "123", "01700000000", "._-", "1.2_3", "alice 1",
                "alice@1", "\u00e4lice"}) {
            assertThat(IdentifierFormats.isUsername(value)).as(value).isFalse();
        }

        assertThat(IdentifierFormats.isMobile("01700000000")).isTrue();
        for (String value : new String[]{"1".repeat(10), "1".repeat(12), "+8801700000000", "01700 000000",
                "০১৭০০০০০০০০", "০১৭০০০০০০০অ", "ſ1700000000", "٠١٧٠٠٠٠٠٠٠٠"}) {
            assertThat(IdentifierFormats.isMobile(value)).as(value).isFalse();
        }
    }

    @Test
    void emailsFollowTheAcceptedSubsetAndLength() {
        String local = "a".repeat(64);
        String domain = "b".repeat(63) + "." + "c".repeat(63) + ".";
        String longest = local + "@" + domain + "d".repeat(61);
        assertThat(longest).hasSize(254);
        for (String value : new String[]{"a!b.c+d@example.test", "o'brien+tag!#$%&*/=?^_`{|}~-x@sub.example.test",
                longest}) {
            assertThat(IdentifierFormats.isEmail(value)).as(value).isTrue();
        }
        for (String value : new String[]{"not-an-email", "a@example", "a..b@example.test", ".a@example.test",
                "a.@example.test", "a@-example.test", "a@example-.test", "a@example..test", "a@[127.0.0.1]",
                "\"a b\"@example.test", "a@exämple.test", "a".repeat(65) + "@example.test",
                "a@" + "b".repeat(64) + ".test",
                "a@b@example.test", "\"quoted\"@example.test", "user(comment)@example.test", "ä@example.test",
                "a b@example.test", "@example.test", "a@", "a@example.test.",
                // 255 characters with every part valid.
                local + "@" + domain + "d".repeat(62)}) {
            assertThat(IdentifierFormats.isEmail(value)).as(value).isFalse();
        }
    }
}
