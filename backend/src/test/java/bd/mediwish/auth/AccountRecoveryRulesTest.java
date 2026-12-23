package bd.mediwish.auth;

import bd.mediwish.auth.AccountRecoveryCheck.Method;
import bd.mediwish.auth.AccountRecoveryCheck.Outcome;
import bd.mediwish.auth.AccountRecoveryRules.Decision;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.Test;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** U1-01, U1-02, U1-04 and U1-05: the pure recovery rules. */
class AccountRecoveryRulesTest {
    private static final UUID ACTOR = UUID.randomUUID(), TARGET = UUID.randomUUID();
    private static final Instant NOW = Instant.parse("2026-12-05T09:50:00Z");

    @Test
    void onlyAnAdminDecidesAndOnlyAnotherCustomerIsEligible() {
        // The Super Admin holds the ADMIN role, so the ADMIN target row refuses them without an owner id (T07 U1-01).
        for (UserRole actorRole : UserRole.values()) {
            for (UserRole targetRole : UserRole.values()) {
                Decision other = AccountRecoveryRules.decide(actorRole, ACTOR, TARGET, targetRole);
                Decision self = AccountRecoveryRules.decide(actorRole, ACTOR, ACTOR, targetRole);
                if (actorRole != UserRole.ADMIN) {
                    assertThat(other).isEqualTo(Decision.ACTOR_DENIED);
                    assertThat(self).isEqualTo(Decision.ACTOR_DENIED);
                } else {
                    assertThat(other).isEqualTo(targetRole == UserRole.CUSTOMER ? Decision.ELIGIBLE : Decision.NOT_CUSTOMER);
                    assertThat(self).isEqualTo(Decision.SELF);
                }
            }
        }
    }

    @Test
    void aNewCodeUsesTwelveCrockfordSymbolsAndRoundTripsThroughItsDisplayForm() {
        var random = new SecureRandom();
        for (int index = 0; index < 200; index++) {
            String code = AccountRecoveryRules.newCode(random);
            assertThat(code).matches("[0-9A-HJKMNP-TV-Z]{12}");
            String display = AccountRecoveryRules.display(code);
            assertThat(display).matches("[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}");
            assertThat(AccountRecoveryRules.normalize(display)).isEqualTo(code);
        }
    }

    @Test
    void typedCodesAreNormalizedOrRejected() {
        // Input and the code it stands for; null means refused.
        for (String[] row : new String[][]{
                {" 7kq2-m9xd 4htr ", "7KQ2M9XD4HTR"}, {"oOiI-lL00-1111", "001111001111"}, {"7KQ2M9XD4HTR", "7KQ2M9XD4HTR"},
                {null, null}, {"", null}, {"   ", null}, {"7KQ2-M9XD-4HT", null}, {"7KQ2-M9XD-4HTRA", null},
                {"UKQ2-M9XD-4HTR", null}, {"7KQ2-M9XD-4HT!", null}, {"7KQ2_M9XD_4HTR", null}, {"\uFF17KQ2M9XD4HTR", null}}) {
            assertThat(AccountRecoveryRules.normalize(row[0])).as(String.valueOf(row[0])).isEqualTo(row[1]);
        }
    }

    @Test
    void theVerifierIsTheSha256HexOfTheNormalizedCodeAndMatchesOnlyThatCode() {
        String hash = AccountRecoveryRules.verifier("7KQ2M9XD4HTR");
        assertThat(hash).matches("[0-9a-f]{64}").isEqualTo(RefreshTokenHasher.hash("7KQ2M9XD4HTR"));
        assertThat(AccountRecoveryRules.matches(hash, "7KQ2M9XD4HTR")).isTrue();
        assertThat(AccountRecoveryRules.matches(hash, "7KQ2M9XD4HTS")).isFalse();
    }

    @Test
    void aCodeIsUsableUntilJustBeforeItsExpiry() {
        var check = verified();
        Instant expires = NOW.plus(AccountRecoveryRules.CODE_LIFETIME);
        assertThat(check.codeExpiresAt()).isEqualTo(expires);
        assertThat(AccountRecoveryRules.usable(check, expires.minusNanos(1))).isTrue();
        assertThat(AccountRecoveryRules.usable(check, expires)).isFalse();
        check.endCode();
        assertThat(AccountRecoveryRules.usable(check, NOW)).isFalse();
    }

    @Test
    void theFifthWrongCodeEndsTheCodeAndTheFourthDoesNot() {
        var check = verified();
        for (int wrong = 1; wrong <= 4; wrong++) check.countWrongCode();
        assertThat(check.wrongCodes()).isEqualTo(4);
        assertThat(check.codeHash()).isNotNull();
        assertThat(AccountRecoveryRules.usable(check, NOW)).isTrue();
        check.countWrongCode();
        assertThat(check.wrongCodes()).isEqualTo(5);
        assertThat(check.codeHash()).isNull();
        assertThat(AccountRecoveryRules.usable(check, NOW)).isFalse();
    }

    private static AccountRecoveryCheck verified() {
        return new AccountRecoveryCheck(UUID.randomUUID(), NOW, ACTOR, TARGET, Method.VIDEO_CALL, Outcome.VERIFIED,
                "request", AccountRecoveryRules.verifier("7KQ2M9XD4HTR"), NOW.plus(AccountRecoveryRules.CODE_LIFETIME));
    }
}
