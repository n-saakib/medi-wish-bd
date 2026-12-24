package bd.mediwish.catalog;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import static org.assertj.core.api.Assertions.*;

class MoneyTest {
    /** Ticket 65 U-B8 (inverts the old refusal of {@code ১.০০}): Bengali digits map to 0-9 before the decimal pattern. */
    @ParameterizedTest(name = "{0} is {1}")
    @CsvSource({"0.01,0.01", "1,1.00", "1.5,1.50", "000001.50,1.50", "9999999.99,9999999.99",
            "১.০০,1.00", "১,1.00", "১.৫,1.50", "১০৪০.৫০,1040.50", "০.০১,0.01", "৯৯৯৯৯৯৯.৯৯,9999999.99", "1.৫০,1.50"})
    void acceptsPositiveTakaUpToTheStorageBoundInLatinOrBengaliDigits(String typed, String stored) {
        assertThat(Money.parse(typed).toString()).isEqualTo(stored);
        assertThat(Money.parse("1.5").compareTo(Money.parse("1.50"))).isZero();
        assertThat(Money.parse("0.01").compareTo(Money.parse("1"))).isNegative();
    }
    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {" ", "0", "0.00", "-1", "+1", "1.005", "1e3", "1,000", " 1.00", "1.00 ", "12345678", "10000000.00", "NaN", "Infinity", ".50", "1.",
            "১.০০৫", "০.০০", "১,০০০", "১২৩৪৫৬৭৮", "১.০০ ", "১.অ০", "ſ", "١.٠٠", "10000000", "１"})
    void refusesInvalidOrRoundedMoney(String value) {
        assertThatThrownBy(() -> Money.parse(value)).isInstanceOf(InvalidMoneyException.class);
    }
}
