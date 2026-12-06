package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;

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
}
