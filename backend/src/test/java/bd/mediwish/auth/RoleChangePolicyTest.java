package bd.mediwish.auth;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static bd.mediwish.user.UserRole.*;

class RoleChangePolicyTest {
 private static final UUID OWNER=UUID.randomUUID(), ADMIN_ID=UUID.randomUUID(), TARGET=UUID.randomUUID();
 enum Who {
  OWNER_USER(OWNER), ADMIN_USER(ADMIN_ID), TARGET_USER(TARGET), NOBODY(null);
  private final UUID id;
  Who(UUID id) { this.id=id; }
 }
 @ParameterizedTest(name="{0} {1} on {2}, {3} to {4}, version {5} expecting {6}, owner {7}: {8}")
 @CsvSource({
  // A non-Admin is refused, even for a repeated assignment on themselves with a stale version.
  "MODERATOR, TARGET_USER, TARGET_USER, MODERATOR, MODERATOR, 1, 0, OWNER_USER, ACTOR_NOT_ADMIN",
  // No one changes their own role or the Super Admin's; a repeated assignment is no change before either rule.
  "ADMIN, ADMIN_USER, ADMIN_USER, ADMIN, CUSTOMER,        2, 0, OWNER_USER, REFUSED_SELF",
  "ADMIN, ADMIN_USER, ADMIN_USER, ADMIN, DELIVERY_PERSON, 2, 0, OWNER_USER, REFUSED_SELF",
  "ADMIN, ADMIN_USER, ADMIN_USER, ADMIN, MODERATOR,       2, 0, OWNER_USER, REFUSED_SELF",
  "ADMIN, ADMIN_USER, ADMIN_USER, ADMIN, ADMIN,           2, 0, OWNER_USER, NO_CHANGE",
  "ADMIN, OWNER_USER, OWNER_USER, ADMIN, CUSTOMER,        2, 0, OWNER_USER, REFUSED_SELF",
  "ADMIN, OWNER_USER, OWNER_USER, ADMIN, DELIVERY_PERSON, 2, 0, OWNER_USER, REFUSED_SELF",
  "ADMIN, OWNER_USER, OWNER_USER, ADMIN, MODERATOR,       2, 0, OWNER_USER, REFUSED_SELF",
  "ADMIN, OWNER_USER, OWNER_USER, ADMIN, ADMIN,           2, 0, OWNER_USER, NO_CHANGE",
  "ADMIN, ADMIN_USER, OWNER_USER, ADMIN, CUSTOMER,        2, 0, OWNER_USER, REFUSED_SUPER_ADMIN",
  "ADMIN, ADMIN_USER, OWNER_USER, ADMIN, DELIVERY_PERSON, 2, 0, OWNER_USER, REFUSED_SUPER_ADMIN",
  "ADMIN, ADMIN_USER, OWNER_USER, ADMIN, MODERATOR,       2, 0, OWNER_USER, REFUSED_SUPER_ADMIN",
  "ADMIN, ADMIN_USER, OWNER_USER, ADMIN, ADMIN,           2, 0, OWNER_USER, NO_CHANGE",
  // Only the owner sets or removes ADMIN, whatever the version; with no recorded owner nobody does.
  "ADMIN, ADMIN_USER, TARGET_USER, CUSTOMER, ADMIN, 2, 0, OWNER_USER, REFUSED_ADMIN_ROLE",
  "ADMIN, ADMIN_USER, TARGET_USER, ADMIN, CUSTOMER, 2, 0, OWNER_USER, REFUSED_ADMIN_ROLE",
  "ADMIN, ADMIN_USER, TARGET_USER, CUSTOMER, ADMIN, 0, 0, NOBODY,     REFUSED_ADMIN_ROLE",
  // An actual change needs the current version.
  "ADMIN, ADMIN_USER, TARGET_USER, CUSTOMER, MODERATOR, 2, 0, OWNER_USER, STALE",
  "ADMIN, ADMIN_USER, TARGET_USER, CUSTOMER, CUSTOMER,  2, 0, OWNER_USER, NO_CHANGE",
  // The owner sets and removes ADMIN; an ordinary Admin makes the six lower-role changes.
  "ADMIN, OWNER_USER, TARGET_USER, CUSTOMER, ADMIN,     0, 0, OWNER_USER, APPLY",
  "ADMIN, OWNER_USER, TARGET_USER, ADMIN, MODERATOR,    0, 0, OWNER_USER, APPLY",
  "ADMIN, ADMIN_USER, TARGET_USER, CUSTOMER, DELIVERY_PERSON,  0, 0, OWNER_USER, APPLY",
  "ADMIN, ADMIN_USER, TARGET_USER, CUSTOMER, MODERATOR,        0, 0, OWNER_USER, APPLY",
  "ADMIN, ADMIN_USER, TARGET_USER, DELIVERY_PERSON, CUSTOMER,  0, 0, OWNER_USER, APPLY",
  "ADMIN, ADMIN_USER, TARGET_USER, DELIVERY_PERSON, MODERATOR, 0, 0, OWNER_USER, APPLY",
  "ADMIN, ADMIN_USER, TARGET_USER, MODERATOR, CUSTOMER,        0, 0, OWNER_USER, APPLY",
  "ADMIN, ADMIN_USER, TARGET_USER, MODERATOR, DELIVERY_PERSON, 0, 0, OWNER_USER, APPLY"})
 void theFirstMatchingRuleDecides(UserRole actorRole, Who actor, Who target, UserRole current, UserRole requested,
   long version, long expected, Who owner, RoleChangePolicy.Outcome outcome) {
  assertThat(RoleChangePolicy.decide(actorRole,actor.id,target.id,current,requested,version,expected,owner.id))
    .isEqualTo(outcome);
 }
 @Test void assignableRolesReflectSelfOwnerAndOrdinaryAdminBoundaries() {
  assertThat(RoleChangePolicy.assignableRoles(OWNER,OWNER,ADMIN,OWNER)).isEmpty();
  assertThat(RoleChangePolicy.assignableRoles(ADMIN_ID,OWNER,ADMIN,OWNER)).isEmpty();
  assertThat(RoleChangePolicy.assignableRoles(ADMIN_ID,ADMIN_ID,ADMIN,OWNER)).isEmpty();
  assertThat(RoleChangePolicy.assignableRoles(OWNER,TARGET,ADMIN,OWNER)).containsExactly(CUSTOMER,DELIVERY_PERSON,MODERATOR,ADMIN);
  assertThat(RoleChangePolicy.assignableRoles(ADMIN_ID,TARGET,ADMIN,OWNER)).isEmpty();
  assertThat(RoleChangePolicy.assignableRoles(ADMIN_ID,TARGET,CUSTOMER,OWNER)).containsExactly(CUSTOMER,DELIVERY_PERSON,MODERATOR);
 }
}
