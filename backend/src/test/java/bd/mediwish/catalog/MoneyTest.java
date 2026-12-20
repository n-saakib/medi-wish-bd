package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import static org.assertj.core.api.Assertions.*;

class MoneyTest {
    @ParameterizedTest
    @ValueSource(strings = {"0.01", "1", "1.5", "1.50", "9999999.99", "000001.50"})
    void acceptsExactPositiveBdtWithinTheStorageBoundary(String value) {
        assertThat(Money.parse(value).value().scale()).isEqualTo(2);
    }
    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {" ", "0", "0.00", "-1", "+1", "1.005", "1e3", "1,000", " 1.00", "1.00 ", "12345678", "10000000.00", "NaN", "Infinity", ".50", "1.",
            "১.০০৫", "০.০০", "১,০০০", "১২৩৪৫৬৭৮", "১.০০ ", "১.অ০", "ſ", "١.٠٠"})
    void refusesInvalidOrRoundedMoney(String value) {
        assertThatThrownBy(() -> Money.parse(value)).isInstanceOf(InvalidMoneyException.class);
    }
    /** Ticket 65 U-B8 (inverts the old refusal of {@code ১.০০}): Bengali digits map to 0-9 before the decimal pattern. */
    @ParameterizedTest
    @ValueSource(strings = {"১.০০", "১", "১.৫", "১০৪০.৫০", "০.০১", "৯৯৯৯৯৯৯.৯৯", "1.৫০"})
    void acceptsBengaliDigitsAsTheSameMoneyAsLatinDigits(String value) {
        Money money = Money.parse(value);
        assertThat(money.value().scale()).isEqualTo(2);
        assertThat(money).isEqualByComparingTo(Money.parse(value.chars()
                .map(c -> c >= 0x09E6 && c <= 0x09EF ? '0' + (c - 0x09E6) : c)
                .collect(StringBuilder::new, StringBuilder::appendCodePoint, StringBuilder::append).toString()));
    }
    @Test
    void storesBengaliDigitMoneyInLatinDigits() {
        assertThat(Money.parse("১০৪০.৫০").toString()).isEqualTo("1040.50");
        assertThat(Money.parse("১.০০").toString()).isEqualTo("1.00");
    }
    @Test
    void displaysTwoDecimalsAndComparesNumericValue() {
        assertThat(Money.parse("1.5").toString()).isEqualTo("1.50");
        assertThat(Money.parse("1.5").compareTo(Money.parse("1.50"))).isZero();
        assertThat(Money.parse("0.01").compareTo(Money.parse("1"))).isNegative();
    }
}
