package bd.mediwish.notification;

import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 26 U-N12: random 20-symbol Crockford keys matching the database CHECK and SSL Wireless csms_id. */
class DedupeKeysTest {
    // U-N12
    @Test
    void keysUseTheCrockfordAlphabetAndTheCheckShape() {
        assertThat(DedupeKeys.ALPHABET).hasSize(32).doesNotContain("I", "L", "O", "U");
        var random = new Random(26);
        var keys = new HashSet<String>();
        var seen = new HashSet<Character>();
        for (int i = 0; i < 1000; i++) {
            String key = DedupeKeys.next(random);
            assertThat(key).matches("^[0-9A-HJKMNP-TV-Z]{20}$").matches("^[A-Za-z0-9]{1,20}$");
            keys.add(key);
            for (char symbol : key.toCharArray()) seen.add(symbol);
        }
        assertThat(keys).hasSize(1000);
        assertThat(seen).as("every symbol can appear").hasSize(32);
    }
}
