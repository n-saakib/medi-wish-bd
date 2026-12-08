package bd.mediwish.payment;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 27 U-B2: the request fingerprint is SHA-256 of {@code v1|amount|BDT}; the attempt key is not part of it. */
class PaymentFingerprintTest {
    @Test
    void equalAmountsMatchAndAnyOtherAmountDiffers() {
        String fingerprint = PaymentRules.fingerprint(new BigDecimal("117.20"));
        assertThat(fingerprint).matches("[0-9a-f]{64}");
        assertThat(PaymentRules.fingerprint(new BigDecimal("117.2"))).isEqualTo(fingerprint);
        assertThat(PaymentRules.fingerprint(new BigDecimal("117.21"))).isNotEqualTo(fingerprint);
        assertThat(PaymentRules.fingerprint(new BigDecimal("1172.00"))).isNotEqualTo(fingerprint);
        // The only input is the amount, so two attempt keys with one amount share the fingerprint.
        assertThat(PaymentRules.fingerprint(new BigDecimal("117.20"))).isEqualTo(fingerprint);
    }

    @Test
    void theCanonicalFormIsPinned() {
        // SHA-256 of "v1|10.00|BDT".
        assertThat(PaymentRules.fingerprint(new BigDecimal("10")))
                .isEqualTo("434459c325c3ba8da274f6ae3c8fb925738ede301a8fb3db57099a032c9fc1ce");
    }
}
