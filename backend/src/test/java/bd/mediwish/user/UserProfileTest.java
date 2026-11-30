package bd.mediwish.user;

import org.junit.jupiter.api.Test;

import java.lang.reflect.RecordComponent;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class UserProfileTest {
    @Test
    void carriesTheUsersProfileFieldsAndTheOneCurrentRoleButNeverTheVerifier() {
        var user = new User("alice_1", "01700000000", "alice@example.com", "encoded-verifier");

        assertThat(UserProfile.from(user))
                .isEqualTo(new UserProfile("alice_1", "01700000000", "alice@example.com", UserRole.CUSTOMER));
        assertThat(UserProfile.class.getRecordComponents()).extracting(RecordComponent::getName)
                .containsExactly("username", "mobile", "email", "role");
    }

    @Test
    void eachSingleRoleIsReportedAsItIs() {
        for (UserRole role : UserRole.values()) {
            var user = new User("alice_1", "01700000000", null, "encoded-verifier");
            user.replaceRole(role);
            assertThat(UserProfile.from(user).role()).isEqualTo(role);
        }
    }

    @Test
    void zeroOrSeveralRolesFailLoudlyInsteadOfGuessing() throws Exception {
        for (Set<UserRole> assigned : Set.of(Set.<UserRole>of(), Set.of(UserRole.CUSTOMER, UserRole.ADMIN))) {
            var user = new User("alice_1", "01700000000", null, "encoded-verifier");
            var field = User.class.getDeclaredField("roles");
            field.setAccessible(true);
            @SuppressWarnings("unchecked") var roles = (Set<UserRole>) field.get(user);
            roles.clear();
            roles.addAll(assigned);
            assertThatThrownBy(() -> UserProfile.from(user)).isInstanceOf(IllegalStateException.class)
                    .hasMessageNotContaining("alice_1");
        }
    }
}
