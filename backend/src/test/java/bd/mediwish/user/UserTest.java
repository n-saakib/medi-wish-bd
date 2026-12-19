package bd.mediwish.user;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;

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
}
