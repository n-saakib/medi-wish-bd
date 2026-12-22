package bd.mediwish.user;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 65 U-B8: the one shared Bengali-digit mapper. It maps exactly U+09E6 to U+09EF onto 0 to 9 and leaves every
 * other character, including other Bengali letters and the joiner characters, untouched.
 */
class BengaliDigitsTest {
    @Test
    void mapsEachBengaliDigitToItsLatinDigit() {
        String[] bengali = {"\u09E6", "\u09E7", "\u09E8", "\u09E9", "\u09EA", "\u09EB", "\u09EC", "\u09ED", "\u09EE",
                "\u09EF"};
        for (int digit = 0; digit < 10; digit++) {
            assertThat(BengaliDigits.toLatin(bengali[digit])).as("digit " + digit).isEqualTo(String.valueOf(digit));
        }
        assertThat(BengaliDigits.toLatin("\u09E6\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE\u09EF"))
                .isEqualTo("0123456789");

        // Mixed with Latin digits and other text, digit by digit, keeping length and order.
        assertThat(BengaliDigits.toLatin("\u09E6\u09E7" + "7\u09E8" + "00" + "\u09E9" + "0\u09EA" + "5\u09EB\u09EC"))
                .isEqualTo("01720030455" + "6");
        assertThat(BengaliDigits.toLatin("MW-\u09ED" + "K\u09E9" + "Q-\u09EF\u09E8" + "XD")).isEqualTo("MW-7K3Q-92XD");
        assertThat(BengaliDigits.toLatin("\u09E7\u09E8,\u09E9\u09EA\u09EB.\u09EC\u09ED")).isEqualTo("12,345.67");
        assertThat(BengaliDigits.toLatin("\u09F3\u09E7\u09E6\u09E6")).isEqualTo("\u09F3100");
        assertThat(BengaliDigits.toLatin("\u0995\u09E7\u0996")).isEqualTo("\u0995" + "1" + "\u0996");
        assertThat(BengaliDigits.toLatin("\u09B0\u200D\u09CD\u09AF\u200C\u09E7")).isEqualTo("\u09B0\u200D\u09CD\u09AF\u200C1");
        String typed = "\u09E7a\u09E8b\u09E9c";
        assertThat(BengaliDigits.toLatin(typed)).isEqualTo("1a2b3c").hasSameSizeAs(typed);
    }

    @Test
    void everythingElseIsReturnedUnchanged() {
        for (String text : new String[] {null, "", " ", "0123456789", "01712345678", "MW-7K3Q-92XD", "napa 500",
                "a.b-c_d@e.f",
                // Letters, a vowel sign, the virama, the taka sign U+09F3 and the digits' neighbours U+09E5 and U+09F0.
                "\u0985", "\u0995\u0996", "\u09BE", "\u09CD", "\u09F3", "\u09E5", "\u09F0", "\u09E4", "\u09F1",
                "\u0995\u09CD\u09B7", "\u09B8\u09BE\u0997\u09B0",
                // The joiners alone.
                "\u200D", "\u200C",
                // Arabic-Indic, Devanagari and fullwidth digits: only the Bengali block is accepted.
                "\u0661", "\u06F1", "\u0967", "\uFF11", "\u00B2", "\u2461"}) {
            assertThat(BengaliDigits.toLatin(text)).as(String.valueOf(text)).isEqualTo(text);
        }
    }
}
