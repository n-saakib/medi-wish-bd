package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 25 U-B18: the Delivery Fee is a required operational input from 0.00 to 9,999,999.99 (E11). */
class DeliveryFeeTest {

    // U-B18
    @Test
    void missingOrInvalidValuesFailStartup() {
        for (String value : new String[] {null, "", " ", "-1.00", "1.005", "10000000.00", "abc", "1e2", " 17.25", "17,25"}) {
            assertThatThrownBy(() -> new DeliveryFee(value)).as(String.valueOf(value))
                    .isInstanceOf(IllegalStateException.class).hasMessage(DeliveryFee.RULE);
        }
    }

    @Test
    void validValuesAreServedAtScaleTwo() {
        assertThat(new DeliveryFee("0.00").current().toPlainString()).isEqualTo("0.00");
        assertThat(new DeliveryFee("17.25").current().toPlainString()).isEqualTo("17.25");
        assertThat(new DeliveryFee("17").current().toPlainString()).isEqualTo("17.00");
        assertThat(new DeliveryFee("17.2").current().toPlainString()).isEqualTo("17.20");
        assertThat(new DeliveryFee("9999999.99").current().toPlainString()).isEqualTo("9999999.99");
    }
}
