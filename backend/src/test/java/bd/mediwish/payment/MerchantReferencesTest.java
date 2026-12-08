package bd.mediwish.payment;

import org.junit.jupiter.api.Test;

import java.security.SecureRandom;
import java.util.HashSet;
import java.util.random.RandomGenerator;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 27 U-B3: {@code MWP} and 20 Crockford Base32 symbols from the injected random (D11). */
class MerchantReferencesTest {
    @Test
    void aReferenceIsThePrefixAndTwentyCrockfordSymbols() {
        var random = new SecureRandom();
        var seen = new HashSet<String>();
        for (int i = 0; i < 1000; i++) {
            String reference = MerchantReferences.next(random);
            assertThat(reference).hasSize(23).hasSizeLessThanOrEqualTo(30).matches("MWP[0-9A-HJKMNP-TV-Z]{20}");
            seen.add(reference);
        }
        assertThat(seen).hasSize(1000);
    }

    @Test
    void theSymbolsComeFromTheInjectedRandom() {
        RandomGenerator zeros = () -> 0L;
        assertThat(MerchantReferences.next(zeros)).isEqualTo("MWP" + "0".repeat(20));
    }
}
