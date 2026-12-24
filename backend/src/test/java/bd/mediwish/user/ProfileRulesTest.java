package bd.mediwish.user;

import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.params.provider.Arguments.arguments;

class ProfileRulesTest {
    private static final String MOBILE = "01700000000";
    private static final LocalDate TODAY = LocalDate.of(2026, 10, 4);

    private final ProfileRules rules = new ProfileRules(new UserIdentifierNormalizer());

    @Test
    void currentPasswordIsBoundedUnchangedAndExcludedFromDiagnostics() {
        String password = "  current-secret  ";
        ProfileEdit edit = rules.validate(new ProfileEdit(null, null, MOBILE, null, 0L, password), TODAY);
        assertThat(edit.currentPassword()).isEqualTo(password);
        assertThat(edit.toString()).doesNotContain(password).doesNotContain(MOBILE);
        assertThat(rules.validate(new ProfileEdit(null, null, MOBILE, null, 0L, "x".repeat(128)), TODAY)
                .currentPassword()).hasSize(128);
        assertThatThrownBy(() -> rules.validate(new ProfileEdit(null, null, MOBILE, null, 0L, "x".repeat(129)), TODAY))
                .isInstanceOf(InvalidProfileException.class)
                .satisfies(error -> assertThat(((InvalidProfileException) error).field()).isEqualTo("currentPassword"));
    }

    @Test
    void normalizesOptionalFieldsAndKeepsTheVersion() {
        assertThat(rules.validate(new ProfileEdit("  Demo   Profile  ", "  A.B@Example.test  ", " " + MOBILE + " ",
                LocalDate.of(1900, 1, 1), 7L, null), TODAY)).isEqualTo(
                new ProfileEdit("Demo Profile", "a.b@example.test", MOBILE, LocalDate.of(1900, 1, 1), 7L, null));
        assertThat(rules.validate(new ProfileEdit("  ", "   ", MOBILE, null, 0L, null), TODAY))
                .isEqualTo(new ProfileEdit(null, null, MOBILE, null, 0L, null));
        for (String mobile : new String[]{"\t01800000000 ", "00000000000", "99999999999"}) {
            assertThat(rules.validate(new ProfileEdit(null, null, mobile, null, 0L, null), TODAY).mobile()).as(mobile)
                    .isEqualTo(mobile.trim());
        }
        assertThat(rules.validate(new ProfileEdit(null, null, "০১৮০০০০০০০০", null, 0L, null), TODAY).mobile())
                .isEqualTo("01800000000");
    }

    static Stream<Arguments> invalidFields() {
        return Stream.of(
                arguments("no mobile", edit(null, null, null, null, 0L), "mobile"),
                arguments("empty mobile", edit(null, null, "", null, 0L), "mobile"),
                arguments("blank mobile", edit(null, null, "   ", null, 0L), "mobile"),
                arguments("short mobile", edit(null, null, "123", null, 0L), "mobile"),
                arguments("mobile with country code", edit(null, null, "+8801700000000", null, 0L), "mobile"),
                arguments("mobile with a letter", edit(null, null, "0180000000x", null, 0L), "mobile"),
                arguments("12-digit mobile", edit(null, null, "017000000000", null, 0L), "mobile"),
                arguments("mobile with a space inside", edit(null, null, "0170 000000", null, 0L), "mobile"),
                arguments("full-width digits", edit(null, null, "\uFF10\uFF11\uFF17\uFF10\uFF10\uFF10\uFF10\uFF10\uFF10\uFF10\uFF10", null, 0L), "mobile"),
                arguments("mobile with a hyphen inside", edit(null, null, "0170-000000", null, 0L), "mobile"),
                arguments("mobile padded with U+00A0", edit(null, null, "\u00A0" + MOBILE + "\u00A0", null, 0L), "mobile"),
                arguments("mobile padded with U+FEFF", edit(null, null, "\uFEFF" + MOBILE + "\uFEFF", null, 0L), "mobile"),
                arguments("10 Bengali digits", edit(null, null, "০১৮০০০০০০০", null, 0L), "mobile"),
                arguments("12 Bengali digits", edit(null, null, "০১৮০০০০০০০০০", null, 0L), "mobile"),
                arguments("bell inside a name", edit("A\u0007B", null, MOBILE, null, 0L), "fullName"),
                arguments("NUL inside a name", edit("A\0B", null, MOBILE, null, 0L), "fullName"),
                arguments("double-dot email", edit(null, "a..b@example.test", MOBILE, null, 0L), "email"),
                arguments("birth date before 1900", edit(null, null, MOBILE, LocalDate.of(1899, 12, 31), 0L), "dateOfBirth"),
                arguments("birth date after today", edit(null, null, MOBILE, TODAY.plusDays(1), 0L), "dateOfBirth"),
                arguments("no version", edit(null, null, MOBILE, null, null), "version"),
                arguments("negative version", edit(null, null, MOBILE, null, -1L), "version"),
                arguments("line feed inside a name", edit("A\nB", null, MOBILE, null, 0L), "fullName"),
                arguments("tab before a name", edit("\tAlice", null, MOBILE, null, 0L), "fullName"),
                arguments("line separator in a name", edit("Alice Bob", null, MOBILE, null, 0L), "fullName"),
                arguments("paragraph separator in a name", edit("Alice Bob", null, MOBILE, null, 0L), "fullName"));
    }

    private static ProfileEdit edit(String name, String email, String mobile, LocalDate dateOfBirth, Long version) {
        return new ProfileEdit(name, email, mobile, dateOfBirth, version, null);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidFields")
    void eachInvalidFieldIsRefused(String row, ProfileEdit edit, String field) {
        assertThatThrownBy(() -> rules.validate(edit, TODAY))
                .isInstanceOf(InvalidProfileException.class)
                .satisfies(error -> assertThat(((InvalidProfileException) error).field()).isEqualTo(field));
    }

    @Test
    void checksTheTrimmedNameLengthBeforeCollapsingInternalSpaces() {
        String atLimit = "A" + " ".repeat(98) + "B";
        assertThat(rules.validate(new ProfileEdit("  " + atLimit + "  ", null, MOBILE, null, 0L, null), TODAY).fullName())
                .isEqualTo("A B");
        assertThatThrownBy(() -> rules.validate(new ProfileEdit("n".repeat(101), null, MOBILE, null, 0L, null), TODAY))
                .isInstanceOf(InvalidProfileException.class)
                .satisfies(error -> assertThat(((InvalidProfileException) error).field()).isEqualTo("fullName"));
        for (int spaces : new int[]{99, 100}) {
            String overLimit = "A" + " ".repeat(spaces) + "B";
            assertThatThrownBy(() -> rules.validate(new ProfileEdit(overLimit, null, MOBILE, null, 0L, null), TODAY))
                    .isInstanceOf(InvalidProfileException.class)
                    .satisfies(error -> assertThat(((InvalidProfileException) error).field()).isEqualTo("fullName"));
        }
    }

    @Test
    void onlyAnActiveAccountIsEditableOverEveryState() {
        // Ticket 47: a closed account gets the same refusal as a closing one.
        for (AccountState state : AccountState.values()) {
            if (state == AccountState.ACTIVE) rules.requireEditable(state);
            else assertThatThrownBy(() -> rules.requireEditable(state)).as(state.name())
                    .isInstanceOf(AccountClosingException.class);
        }
    }
}
