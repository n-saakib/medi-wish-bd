package bd.mediwish.address;

import org.junit.jupiter.api.Test;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;

class AddressRulesTest {
    private final AddressFields valid = new AddressFields("Home", "Demo Recipient", "01700000000", "House 1", "Dhaka");
    @Test void normalizesOptionalLabelsAndSpacesAfterCheckingTrimmedLength() {
        assertThat(AddressRules.validate(new AddressFields("  ", " Demo   Recipient ", " 01700000000 ", " House   1 ", " Dhaka ")))
                .isEqualTo(new AddressFields(null, "Demo Recipient", "01700000000", "House 1", "Dhaka"));
        assertThat(AddressRules.validate(new AddressFields(null, valid.recipientName(), valid.mobile(), valid.addressLine(), valid.city())).label()).isNull();
        // Only ordinary outer spaces are trimmed: a no-break space and a byte-order mark belong to the name.
        assertThat(AddressRules.validate(new AddressFields(null, " \u00A0Demo Recipient\uFEFF ", valid.mobile(), valid.addressLine(), valid.city())).recipientName())
                .isEqualTo("\u00A0Demo Recipient\uFEFF");
        assertThatThrownBy(() -> AddressRules.validate(new AddressFields("x" + " ".repeat(40) + "y", valid.recipientName(), valid.mobile(), valid.addressLine(), valid.city())))
                .isInstanceOf(InvalidAddressException.class);
    }
    /** Ticket 65 U-B8 (inverts the old refusal): Bengali digits map to 0-9 before the 11-digit check; nothing else maps. */
    @Test void aMobileIsElevenDigitsAndABengaliOneIsKeptInLatinDigits() {
        assertThat(AddressRules.validate(new AddressFields(null, valid.recipientName(), "০১৭০০০০০০০০", valid.addressLine(), valid.city())).mobile())
                .isEqualTo("01700000000");
        assertThat(AddressRules.validate(new AddressFields(null, valid.recipientName(), " ০১৭১২৩৪৫৬৭৮ ", valid.addressLine(), valid.city())).mobile())
                .isEqualTo("01712345678");
        // Free text is not a typed numeric field: Bengali digits in an address line stay as entered.
        assertThat(AddressRules.validate(new AddressFields(null, valid.recipientName(), valid.mobile(), "House ১২", valid.city())).addressLine())
                .isEqualTo("House ১২");

        // The longest and shortest digit values are accepted; every other shape is refused under the mobile field.
        for (String mobile : new String[]{"00000000000", "99999999999"}) {
            assertThat(AddressRules.validate(new AddressFields(null, valid.recipientName(), mobile, valid.addressLine(), valid.city())).mobile())
                    .as(mobile).isEqualTo(mobile);
        }
        for (String invalid : new String[]{null, "", "0170000000", "+8801700000000", "0170000000x",
                "০১৭০০০০০০০", "০১৭০০০০০০০০০", "ſ1700000000", "০১৭০০০০০০০অ",
                // Full-width digits, a hyphen or a space inside, and padding that trim() leaves.
                "\uFF10\uFF11\uFF17\uFF10\uFF10\uFF10\uFF10\uFF10\uFF10\uFF10\uFF10", "0170-000000", "0170 000000",
                "\u00A001700000000\u00A0", "\uFEFF01700000000\uFEFF"}) {
            assertThatThrownBy(() -> AddressRules.validate(new AddressFields(null, valid.recipientName(), invalid, valid.addressLine(), valid.city())))
                    .as(String.valueOf(invalid))
                    .isInstanceOf(InvalidAddressException.class)
                    .satisfies(error -> assertThat(((InvalidAddressException) error).field()).isEqualTo("mobile"));
        }
    }
    @Test void enforcesCapAndPreservesRepositorySuccessorOrderEvenForSignedUuidValues() {
        AddressRules.requireRoom(2);
        assertThatThrownBy(() -> AddressRules.requireRoom(3)).isInstanceOf(AddressBookFullException.class);
        var first = new SavedAddress(UUID.randomUUID(), UUID.fromString("00000000-0000-0000-0000-000000000001"), valid, false, Instant.EPOCH);
        var second = new SavedAddress(first.userId(), UUID.fromString("ffffffff-ffff-ffff-ffff-ffffffffffff"), valid, false, Instant.EPOCH);
        assertThat(AddressRules.successor(List.of(first, second))).contains(first);
        assertThat(AddressRules.successor(List.of())).isEmpty();
        assertThat(AddressRules.sameCreate(first, valid)).isTrue();
    }
    @Test void computesAllAcceptedDhakaWeekAndMonthBoundaries() {
        String[][] rows = {
                {"2026-10-11T17:59:59.999999Z", "2026-10-04T18:00:00Z", "2026-10-11T18:00:00Z", "2026-09-30T18:00:00Z", "2026-10-31T18:00:00Z"},
                {"2026-10-11T18:00:00Z", "2026-10-11T18:00:00Z", "2026-10-18T18:00:00Z", "2026-09-30T18:00:00Z", "2026-10-31T18:00:00Z"},
                {"2026-10-04T20:00:00Z", "2026-10-04T18:00:00Z", "2026-10-11T18:00:00Z", "2026-09-30T18:00:00Z", "2026-10-31T18:00:00Z"},
                {"2026-09-30T06:00:00Z", "2026-09-27T18:00:00Z", "2026-10-04T18:00:00Z", "2026-08-31T18:00:00Z", "2026-09-30T18:00:00Z"},
                {"2026-10-01T06:00:00Z", "2026-09-27T18:00:00Z", "2026-10-04T18:00:00Z", "2026-09-30T18:00:00Z", "2026-10-31T18:00:00Z"},
                {"2026-10-31T17:59:59.999999Z", "2026-10-25T18:00:00Z", "2026-11-01T18:00:00Z", "2026-09-30T18:00:00Z", "2026-10-31T18:00:00Z"},
                {"2026-10-31T18:00:00Z", "2026-10-25T18:00:00Z", "2026-11-01T18:00:00Z", "2026-10-31T18:00:00Z", "2026-11-30T18:00:00Z"},
                {"2026-12-31T18:00:00Z", "2026-12-27T18:00:00Z", "2027-01-03T18:00:00Z", "2026-12-31T18:00:00Z", "2027-01-31T18:00:00Z"}};
        for (String[] row : rows) assertThat(AddressRules.changeWindows(Instant.parse(row[0])))
                .isEqualTo(new AddressRules.ChangeWindows(Instant.parse(row[1]), Instant.parse(row[2]), Instant.parse(row[3]), Instant.parse(row[4])));
    }
    @Test void everyTextFieldHasItsOwnBoundsAndReplayIdentity() {
        String[] names = {"label", "recipientName", "mobile", "addressLine", "city"};
        String[] originals = {valid.label(), valid.recipientName(), valid.mobile(), valid.addressLine(), valid.city()};
        int[] lengths = {40, 100, 11, 200, 60};
        var stored = new SavedAddress(UUID.randomUUID(), UUID.randomUUID(), valid, true, Instant.EPOCH);
        for (int field = 0; field < names.length; field++) {
            int index = field;
            for (String bad : new String[]{"x\n", "x\u2028", "x\u2029", "x\r", "x\t", "x\0", "x\u007f", "x\u0085",
                    "\tx", "\rx", "\0x", "x".repeat(lengths[field] + 1)}) {
                String[] values = originals.clone(); values[field] = bad;
                assertThatThrownBy(() -> AddressRules.validate(new AddressFields(values[0], values[1], values[2], values[3], values[4])))
                        .isInstanceOf(InvalidAddressException.class)
                        .satisfies(error -> assertThat(((InvalidAddressException) error).field()).isEqualTo(names[index]));
            }
            String[] changed = originals.clone(); changed[field] = "Different";
            assertThat(AddressRules.sameCreate(stored, new AddressFields(changed[0], changed[1], changed[2], changed[3], changed[4]))).isFalse();
            if (field > 0) {
                for (String absent : new String[]{null, "", "  "}) {
                    String[] missing = originals.clone(); missing[field] = absent;
                    assertThatThrownBy(() -> AddressRules.validate(new AddressFields(missing[0], missing[1], missing[2], missing[3], missing[4])))
                            .as(names[index]).isInstanceOf(InvalidAddressException.class);
                }
            }
            if (!names[field].equals("mobile")) {
                // The limit counts UTF-16 units: half as many characters outside the basic plane still fit.
                String[] longest = originals.clone(); longest[field] = "\uD801\uDC00".repeat(lengths[field] / 2);
                assertThat(AddressRules.validate(new AddressFields(longest[0], longest[1], longest[2], longest[3], longest[4])))
                        .isEqualTo(new AddressFields(longest[0], longest[1], longest[2], longest[3], longest[4]));
                longest[field] = longest[field] + "x";
                assertThatThrownBy(() -> AddressRules.validate(new AddressFields(longest[0], longest[1], longest[2], longest[3], longest[4])))
                        .isInstanceOf(InvalidAddressException.class)
                        .satisfies(error -> assertThat(((InvalidAddressException) error).field()).isEqualTo(names[index]));
            }
        }
    }
    @Test void bothConfiguredLimitsApplyAndRemainingAllowanceClampsToZero() {
        var limits = new AddressRules.ChangeLimits(5, 10);
        AddressRules.requireChangeAllowed(4, 9, limits);
        assertThatThrownBy(() -> AddressRules.requireChangeAllowed(5, 0, limits)).isInstanceOf(AddressChangeLimitException.class);
        assertThatThrownBy(() -> AddressRules.requireChangeAllowed(0, 10, limits)).isInstanceOf(AddressChangeLimitException.class);
        assertThat(AddressRules.allowance(6, 12, limits)).isEqualTo(new AddressRules.ChangeAllowance(5, 10, 0, 0));
        assertThat(AddressRules.allowance(4, 8, limits)).isEqualTo(new AddressRules.ChangeAllowance(5, 10, 1, 2));
        // At the weekly limit, and past both.
        assertThatThrownBy(() -> AddressRules.requireChangeAllowed(5, 5, limits)).isInstanceOf(AddressChangeLimitException.class);
        assertThatThrownBy(() -> AddressRules.requireChangeAllowed(7, 12, limits)).isInstanceOf(AddressChangeLimitException.class);
        assertThat(AddressRules.allowance(5, 5, limits)).isEqualTo(new AddressRules.ChangeAllowance(5, 10, 0, 5));
        assertThat(AddressRules.allowance(7, 12, limits)).isEqualTo(new AddressRules.ChangeAllowance(5, 10, 0, 0));
        var small = new AddressRules.ChangeLimits(1, 2);
        AddressRules.requireChangeAllowed(0, 0, small);
        assertThatThrownBy(() -> AddressRules.requireChangeAllowed(1, 1, small)).isInstanceOf(AddressChangeLimitException.class);
        assertThatThrownBy(() -> AddressRules.requireChangeAllowed(0, 2, small)).isInstanceOf(AddressChangeLimitException.class);
        assertThat(AddressRules.allowance(0, 1, small)).isEqualTo(new AddressRules.ChangeAllowance(1, 2, 1, 1));
        assertThatThrownBy(() -> new AddressRules.ChangeLimits(0, 10)).hasMessageContaining("app.addresses.change-limits.per-week");
        assertThatThrownBy(() -> new AddressRules.ChangeLimits(5, 0)).hasMessageContaining("app.addresses.change-limits.per-month");
    }
}
