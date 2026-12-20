package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 25 U-B10: Tracking Number format, alphabet and non-sequential generation (E13). */
class TrackingNumbersTest {

    // U-B10
    @Test
    void numbersHaveTheFixedFormatAndAlphabetWithoutILOU() {
        assertThat(TrackingNumbers.ALPHABET).hasSize(32).doesNotContain("I", "L", "O", "U");
        var random = new Random(25);
        var symbols = new HashSet<Character>();
        for (int i = 0; i < 2_000; i++) {
            String number = TrackingNumbers.next(random);
            assertThat(number).matches(TrackingNumbers.FORMAT).hasSize(12)
                    .matches("^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$");
            number.substring(3).replace("-", "").chars().forEach(symbol -> symbols.add((char) symbol));
        }
        assertThat(symbols).hasSize(32);
    }

    @Test
    void aFixedSeedSequenceIsNeitherOrderedNorIncrementing() {
        var random = new Random(7);
        var numbers = new ArrayList<String>();
        for (int i = 0; i < 20; i++) numbers.add(TrackingNumbers.next(random));
        assertThat(numbers).doesNotHaveDuplicates();
        assertThat(numbers).isNotEqualTo(numbers.stream().sorted().toList());
        assertThat(numbers).isNotEqualTo(numbers.stream().sorted(java.util.Comparator.reverseOrder()).toList());
    }

    // Ticket 30 D7
    @Test
    void normalizeStripsAndUpperCasesAndRefusesEverythingElse() {
        for (String typed : new String[] {"MW-7K3Q-92XD", " mw-7k3q-92xd ", "\tMw-7K3q-92xD\n"}) {
            assertThat(TrackingNumbers.normalize(typed)).isEqualTo("MW-7K3Q-92XD");
        }
        for (String bad : new String[] {"", " ", "MW-7K3Q-92X", "MW7K3Q92XD", "MW-7K3I-92XD", "MW-7K3O-92XD",
                "MW-7K3Q-92XU", "mw-7k3l-92xd", "mw-7k3q-92x\u017f", "MW-7K3Q-92XD\u00a0", "\uff2dW-7K3Q-92XD",
                "MW-7K3Q-92XD-"}) {
            assertThatThrownBy(() -> TrackingNumbers.normalize(bad)).isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> TrackingNumbers.normalize(null)).isInstanceOf(InvalidRequestException.class);
    }

    /**
     * Ticket 65 U-B8: Bengali digits map to 0-9 before the non-ASCII refusal, so a Tracking Number typed on a Bangla
     * keyboard normalizes to the stored form; every other non-ASCII character (the 'ſ'-to-'S' defence, Bengali
     * letters, Arabic-Indic digits) is still refused.
     */
    @Test
    void normalizeMapsBengaliDigitsButStillRefusesEveryOtherNonAsciiCharacter() {
        // MW-7K3Q-92XD with 7, 3, 9 and 2 written in Bengali digits.
        for (String typed : new String[] {"MW-\u09EDK\u09E9Q-\u09EF\u09E8XD", " mw-\u09EDk\u09E9q-\u09EF\u09E8xd "}) {
            assertThat(TrackingNumbers.normalize(typed)).isEqualTo("MW-7K3Q-92XD");
        }
        for (String bad : new String[] {"MW-\u09EDK\u09E9Q-\u09EF\u09E8X\u017f", "MW-\u09EDK\u09E9Q-\u09EF\u09E8X\u0985",
                "MW-\u09EDK\u09E9Q-\u0669\u0662XD", "MW-\u09EDK\u09E9Q-\u09EF\u09E8X", "MW-\u09EDK\u09E9Q-\u09EF\u09E8XD\u09E6"}) {
            assertThatThrownBy(() -> TrackingNumbers.normalize(bad)).isInstanceOf(InvalidRequestException.class);
        }
    }
}
