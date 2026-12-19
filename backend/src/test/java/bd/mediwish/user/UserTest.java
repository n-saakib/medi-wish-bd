package bd.mediwish.user;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class UserTest {
    @Test
    void aProfileChangeKeepsTheUsernameVerifierAndRoleAndAdvancesOnlyTheProfileSaveVersion() {
        User user = new User("alice_1", "01700000000", "alice@example.test", "encoded");

        user.updateProfile("Alice Example", "01800000000", "new@example.test", LocalDate.of(1990, 5, 1));
        user.bumpProfileVersion();

        assertThat(user.username()).isEqualTo("alice_1");
        assertThat(user.fullName()).isEqualTo("Alice Example");
        assertThat(user.mobile()).isEqualTo("01800000000");
        assertThat(user.email()).isEqualTo("new@example.test");
        assertThat(user.dateOfBirth()).isEqualTo(LocalDate.of(1990, 5, 1));
        assertThat(user.profileVersion()).isEqualTo(1);
        assertThat(user.passwordHash()).isEqualTo("encoded");
        assertThat(user.role()).isEqualTo(UserRole.CUSTOMER);
        assertThat(user.accountState()).isEqualTo(AccountState.ACTIVE);
        assertThat(user.rolesVersion()).isZero();

        user.updateProfile("Alice Example", "01800000000", null, null);
        assertThat(user.email()).isNull();
        assertThat(user.dateOfBirth()).isNull();
    }

    @Test
    void registrationAndReplacementAlwaysExposeExactlyOneRole() {
        var user = new User("role_customer", "01700000001", null, "synthetic");
        assertThat(user.role()).isEqualTo(UserRole.CUSTOMER);
        assertThat(user.rolesVersion()).isZero();
        user.replaceRole(UserRole.MODERATOR);
        assertThat(user.roles()).containsExactly(UserRole.MODERATOR);
        user.replaceRole(UserRole.MODERATOR);
        assertThat(user.roles()).containsExactly(UserRole.MODERATOR);
        assertThat(user.rolesVersion()).isZero();
        user.bumpRolesVersion();
        assertThat(user.rolesVersion()).isOne();
        user.replaceRole(UserRole.CUSTOMER);
        assertThat(user.roles()).containsExactly(UserRole.CUSTOMER);
        assertThat(user.profileVersion()).isZero();
    }

    // Ticket 46 U-B1
    @Test
    void requestClosureSetsTheStateAndTheTimeOnlyFromActiveAndNeverAgain() {
        var user = new User("closing_1", "01700000002", null, "synthetic");
        assertThat(user.accountState()).isEqualTo(AccountState.ACTIVE);
        assertThat(user.closureRequestedAt()).isNull();

        Instant first = Instant.parse("2026-12-16T09:30:12.345678Z");
        user.requestClosure(first);
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(user.closureRequestedAt()).isEqualTo(first);
        assertThat(user.profileVersion()).isZero();

        assertThatThrownBy(() -> user.requestClosure(Instant.parse("2026-12-17T00:00:00Z")))
                .isInstanceOf(AccountClosingException.class);
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(user.closureRequestedAt()).isEqualTo(first);
    }

    @Test
    void requestClosureRequiresATime() {
        var user = new User("closing_2", "01700000003", null, "synthetic");
        assertThatThrownBy(() -> user.requestClosure(null)).isInstanceOf(NullPointerException.class);
        assertThat(user.accountState()).isEqualTo(AccountState.ACTIVE);
        assertThat(user.closureRequestedAt()).isNull();
    }

    // ---- Ticket 47 U-B1: the completion writer (the retention projection of the users row) ----

    private static final Instant CLOSED_AT = Instant.parse("2026-12-20T08:10:02.123456Z");

    /** A closing Customer with every profile field set, so a removal that misses one is visible. */
    private static User closingCustomer(String username) {
        var user = new User(username, "01700000010", "closing@example.test", "$argon2id$synthetic");
        user.updateProfile("Synthetic Closing", "01700000010", "closing@example.test", LocalDate.of(1991, 2, 3));
        user.bumpProfileVersion();
        user.bumpRolesVersion();
        user.requestClosure(Instant.parse("2026-12-19T10:00:00.000001Z"));
        return user;
    }

    @Test
    void completeClosureRemovesTheProfilePseudonymisesTheUsernameAndKeepsTheRest() {
        var user = closingCustomer("closing_3");
        var id = user.id();
        var createdAt = user.createdAt();
        var requestedAt = user.closureRequestedAt();

        user.completeClosure(CLOSED_AT, false);

        assertThat(user.accountState()).isEqualTo(AccountState.CLOSED);
        assertThat(user.closedAt()).isEqualTo(CLOSED_AT);
        assertThat(user.fullName()).isNull();
        assertThat(user.dateOfBirth()).isNull();
        assertThat(user.email()).isNull();
        assertThat(user.mobile()).isNull();
        assertThat(user.passwordHash()).isEqualTo(User.CLOSED_PASSWORD).isEqualTo("!closed");
        assertThat(user.username()).isEqualTo("closed:" + id.toString().replace("-", ""));
        assertThat(user.username()).matches(Pattern.compile("closed:[0-9a-f]{32}"));
        // Kept: the evidence anchors and the account facts.
        assertThat(user.id()).isEqualTo(id);
        assertThat(user.role()).isEqualTo(UserRole.CUSTOMER);
        assertThat(user.createdAt()).isEqualTo(createdAt);
        assertThat(user.closureRequestedAt()).isEqualTo(requestedAt);
        assertThat(user.rolesVersion()).isOne();
        assertThat(user.profileVersion()).isOne();
    }

    @Test
    void aFormerStaffAccountKeepsItsUsernameButLosesEveryOtherProfileField() {
        var user = closingCustomer("former_mod");

        user.completeClosure(CLOSED_AT, true);

        assertThat(user.username()).isEqualTo("former_mod");
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSED);
        assertThat(user.closedAt()).isEqualTo(CLOSED_AT);
        assertThat(user.fullName()).isNull();
        assertThat(user.dateOfBirth()).isNull();
        assertThat(user.email()).isNull();
        assertThat(user.mobile()).isNull();
        assertThat(user.passwordHash()).isEqualTo(User.CLOSED_PASSWORD);
    }

    @Test
    void completeClosureRefusesAnActiveAccountAndChangesNothing() {
        var user = new User("active_1", "01700000011", "active@example.test", "encoded");
        user.updateProfile("Synthetic Active", "01700000011", "active@example.test", LocalDate.of(1990, 1, 1));

        assertThatThrownBy(() -> user.completeClosure(CLOSED_AT, false)).isInstanceOf(IllegalStateException.class);

        assertThat(user.accountState()).isEqualTo(AccountState.ACTIVE);
        assertThat(user.closedAt()).isNull();
        assertThat(user.username()).isEqualTo("active_1");
        assertThat(user.mobile()).isEqualTo("01700000011");
        assertThat(user.email()).isEqualTo("active@example.test");
        assertThat(user.fullName()).isEqualTo("Synthetic Active");
        assertThat(user.dateOfBirth()).isEqualTo(LocalDate.of(1990, 1, 1));
        assertThat(user.passwordHash()).isEqualTo("encoded");
    }

    @Test
    void completeClosureRefusesAClosedAccountAndKeepsTheFirstCompletionTime() {
        var user = closingCustomer("closing_4");
        user.completeClosure(CLOSED_AT, false);
        String username = user.username();

        assertThatThrownBy(() -> user.completeClosure(Instant.parse("2026-12-21T00:00:00Z"), true))
                .isInstanceOf(IllegalStateException.class);

        assertThat(user.accountState()).isEqualTo(AccountState.CLOSED);
        assertThat(user.closedAt()).isEqualTo(CLOSED_AT);
        assertThat(user.username()).isEqualTo(username);
        assertThat(user.passwordHash()).isEqualTo(User.CLOSED_PASSWORD);
    }

    @Test
    void completeClosureRequiresATime() {
        var user = closingCustomer("closing_5");
        assertThatThrownBy(() -> user.completeClosure(null, false)).isInstanceOf(NullPointerException.class);
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(user.mobile()).isEqualTo("01700000010");
    }

    @Test
    void aClosedAccountNeverTakesANewPasswordAndNeverRequestsClosureAgain() {
        var user = closingCustomer("closing_6");
        user.completeClosure(CLOSED_AT, false);

        assertThatThrownBy(() -> user.replacePasswordHash("$argon2id$replacement"))
                .isInstanceOf(IllegalStateException.class);
        assertThat(user.passwordHash()).isEqualTo(User.CLOSED_PASSWORD);

        assertThatThrownBy(() -> user.requestClosure(Instant.parse("2026-12-22T00:00:00Z")))
                .isInstanceOf(AccountClosingException.class);
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSED);
        assertThat(user.closureRequestedAt()).isEqualTo(Instant.parse("2026-12-19T10:00:00.000001Z"));
    }

    @Test
    void aClosingAndAnActiveAccountStillTakeANewPassword() {
        var closing = closingCustomer("closing_7");
        closing.replacePasswordHash("$argon2id$replacement");
        assertThat(closing.passwordHash()).isEqualTo("$argon2id$replacement");

        var active = new User("active_2", "01700000012", null, "encoded");
        active.replacePasswordHash("$argon2id$replacement");
        assertThat(active.passwordHash()).isEqualTo("$argon2id$replacement");
    }
}
