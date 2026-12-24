package bd.mediwish.auth;

import bd.mediwish.auth.AuthApi.Session;
import bd.mediwish.auth.AuthApi.StaffSession;
import bd.mediwish.auth.AuthApi.User;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.params.provider.Arguments.arguments;

/**
 * The real role command joins registration, sessions and the customer and staff hierarchy, and the Admin user list and
 * role history stay private and bounded. Direct requests cannot pass the single-role and ownership rules.
 */
@Tag("integration")
@Tag("security")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class StaffRoleIT {
    private final AuthApi api = AuthApi.start();
    private StaffSession owner;
    private StaffSession admin;

    @BeforeAll
    void provisionStaff() throws Exception {
        owner = api.signedInSuperAdmin();
        admin = api.signedInAdmin();
    }

    @AfterAll
    void close() throws Exception {
        api.close();
    }

    @AfterEach
    void logsOmitSecrets(CapturedOutput output) {
        api.assertLogsOmitSecrets(output);
    }

    @Test
    void theSessionUserReportsTheRoleLoadedOnEveryRequestAndRefresh() throws Exception {
        User user = api.registered();
        Session session = api.signIn(user);
        assertThat(session.user()).isEqualTo(user.profile("CUSTOMER"));
        assertError(api.staffMe(session.accessToken()), 403, "ACCESS_DENIED");
        String refreshToken = session.refreshToken();
        // A direct assignment revokes nothing, so the same access token shows that the role is read per request.
        for (String role : List.of("DELIVERY_PERSON", "MODERATOR", "ADMIN", "CUSTOMER")) {
            api.grantRole(user, role);
            assertThat(json(api.profile(session.accessToken()))).isEqualTo(user.profile(role));
            var staff = api.staffMe(session.accessToken());
            if (role.equals("MODERATOR") || role.equals("ADMIN")) {
                assertThat(staff.statusCode()).as("staff profile of " + role).isEqualTo(200);
            } else {
                assertThat(staff.statusCode()).as("staff profile of " + role).isEqualTo(403);
                assertError(staff, 403, "ACCESS_DENIED");
            }
            Session refreshed = api.session(api.refresh(refreshToken));
            assertThat(refreshed.user()).isEqualTo(user.profile(role));
            refreshToken = refreshed.refreshToken();
        }
    }

    @Test
    void aRoleChangeEndsEverySessionAndAFreshSignInCarriesTheNewRole() throws Exception {
        User target = api.registered();
        UUID id = api.userId(target);
        Session first = api.signIn(target);
        Session second = api.signIn(target);
        var history = new ArrayList<String>();

        var changed = api.putRole(admin.token(), id, "DELIVERY_PERSON", 0);
        assertThat(changed.statusCode()).isEqualTo(200);
        assertDetail(json(changed), id, target.username(), "DELIVERY_PERSON", 1L);
        history.add(historyRow("CUSTOMER", "DELIVERY_PERSON", admin, changed));
        assertThat(api.database().query("SELECT role FROM user_roles WHERE user_id = ?",
                row -> row.getString(1), id)).containsExactly("DELIVERY_PERSON");
        assertEnded("first device", first);
        assertEnded("second device", second);
        assertThat(api.revoked(target, RevocationReason.ROLE_CHANGED)).isEqualTo(2);
        Session delivery = freshSignIn(target, "DELIVERY_PERSON");
        assertError(api.staffMe(delivery.accessToken()), 403, "ACCESS_DENIED");

        history.add(changeByOwner(id, "DELIVERY_PERSON", "MODERATOR", 1));
        assertEnded("delivery person", delivery);
        Session moderator = freshSignIn(target, "MODERATOR");
        assertThat(json(api.staffMe(moderator.accessToken())))
                .isEqualTo(Map.of("username", target.username(), "roles", List.of("MODERATOR"), "superAdmin", false));

        history.add(changeByOwner(id, "MODERATOR", "ADMIN", 2));
        assertEnded("moderator", moderator);
        Session promoted = freshSignIn(target, "ADMIN");

        history.add(changeByOwner(id, "ADMIN", "MODERATOR", 3));
        assertEnded("first Admin sign-in", promoted);
        Session demoted = freshSignIn(target, "MODERATOR");
        assertError(api.adminUsers(demoted.accessToken(), Map.of()), 403, "ACCESS_DENIED");

        history.add(changeByOwner(id, "MODERATOR", "ADMIN", 4));
        assertEnded("demoted Admin", demoted);
        // A second promotion does not revive the token of the first one.
        assertEnded("first Admin sign-in after the second promotion", promoted);
        assertError(api.adminUsers(promoted.accessToken(), Map.of()), 401, "AUTHENTICATION_REQUIRED");
        freshSignIn(target, "ADMIN");

        assertThat(api.database().query("SELECT old_role || '->' || new_role || ' by ' || actor_user_id "
                + "|| ' in ' || request_id FROM user_role_changes WHERE target_user_id = ? ORDER BY occurred_at",
                row -> row.getString(1), id))
                .as("one history row per change, with its actor and the request ID of its answer")
                .containsExactlyElementsOf(history);
        assertThat(api.database().single("SELECT roles_version FROM users WHERE id = ?", Long.class, id)).isEqualTo(5);
    }

    @Test
    void onlyTheOwnerChangesAdminAndSelfAndSuperAdminStayProtected() throws Exception {
        UUID adminId = api.userId(admin.user());
        UUID ownerId = api.userId(owner.user());
        UUID id = api.userId(api.registered());
        // The strict body is a unit test; one request shows that it is wired.
        assertError(api.send("PUT", "/api/admin/users/" + id + "/roles",
                Map.of("Authorization", "Bearer " + admin.token(), "Content-Type", "application/json"),
                "{\"role\":\"MODERATOR\",\"rolesVersion\":\"0\",\"superAdmin\":true}"), 400, "INVALID_REQUEST");
        assertThat(json(api.adminUser(admin.token(), id))).containsEntry("role", "CUSTOMER");
        assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ?",
                Long.class, id)).isZero();

        for (String role : List.of("CUSTOMER", "DELIVERY_PERSON", "MODERATOR")) {
            assertError(api.putRole(admin.token(), adminId, role, 0), 409, "ROLE_CHANGE_REFUSED");
            assertError(api.putRole(owner.token(), ownerId, role, 0), 409, "ROLE_CHANGE_REFUSED");
            assertError(api.putRole(admin.token(), ownerId, role, 0), 409, "ROLE_CHANGE_REFUSED");
        }
        assertThat(api.putRole(admin.token(), adminId, "ADMIN", 99).statusCode()).isEqualTo(200);
        assertThat(api.putRole(admin.token(), ownerId, "ADMIN", 99).statusCode()).isEqualTo(200);
        assertError(api.putRole(admin.token(), id, "ADMIN", 99), 409, "ROLE_CHANGE_REFUSED");
        assertThat(api.putRole(owner.token(), id, "ADMIN", 0).statusCode()).isEqualTo(200);
        for (String role : List.of("CUSTOMER", "DELIVERY_PERSON", "MODERATOR")) {
            assertError(api.putRole(admin.token(), id, role, 1), 409, "ROLE_CHANGE_REFUSED");
        }
        assertThat(api.putRole(owner.token(), id, "MODERATOR", 1).statusCode()).isEqualTo(200);
        assertThat(api.putRole(owner.token(), id, "CUSTOMER", 2).statusCode()).isEqualTo(200);
        assertThat(api.database().single("SELECT super_admin_user_id FROM staff_bootstrap WHERE id = 1", UUID.class))
                .isEqualTo(ownerId);
        assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ?",
                Long.class, id)).isEqualTo(3);
        assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id IN (?, ?)",
                Long.class, ownerId, adminId)).isZero();
    }

    @Test
    void literalPrefixExactRoleAndPagesUseByteOrderAndExcludePrivateFields() throws Exception {
        String prefix = prefix();
        User customer = named(prefix + ".ab");
        User delivery = named(prefix + ".a_");
        User moderator = named(prefix + ".a0");
        User promoted = named(prefix + ".a.b");
        api.grantRole(delivery, "DELIVERY_PERSON");
        api.grantRole(moderator, "MODERATOR");
        api.grantRole(promoted, "ADMIN");

        var response = api.adminUsers(owner.token(), Map.of("username", "  " + prefix.toUpperCase() + ".a  ", "size", 2));
        assertThat(response.statusCode()).isEqualTo(200);
        Map<String, Object> body = json(response);
        assertThat(body).containsOnlyKeys("items", "page", "size", "totalItems")
                .containsEntry("page", 0).containsEntry("size", 2);
        assertThat(((Number) body.get("totalItems")).longValue()).isEqualTo(4);
        assertThat(items(body)).extracting(item -> item.get("username"))
                .containsExactly(promoted.username(), moderator.username());
        for (var item : items(body)) {
            assertThat(item).containsOnlyKeys("id", "username", "role", "superAdmin", "createdAt");
        }
        assertThat(items(json(api.adminUsers(owner.token(), Map.of("username", prefix, "size", 2, "page", 1)))))
                .extracting(item -> item.get("username")).containsExactly(delivery.username(), customer.username());
        assertThat(items(json(api.adminUsers(owner.token(), Map.of("username", delivery.username())))))
                .as("an underscore is text").extracting(item -> item.get("username"))
                .containsExactly(delivery.username());
        assertThat(items(json(api.adminUsers(owner.token(), Map.of("username", prefix + "%")))))
                .as("a percent sign is text").isEmpty();
        assertThat(items(json(api.adminUsers(owner.token(), Map.of("username", prefix + "\\")))))
                .as("a backslash is text").isEmpty();

        var records = items(json(api.adminUsers(owner.token(), Map.of("username", prefix))));
        assertThat(records).extracting(item -> item.get("role"))
                .containsExactly("ADMIN", "MODERATOR", "DELIVERY_PERSON", "CUSTOMER");
        assertThat(records).allSatisfy(item -> assertThat(item.get("superAdmin")).isEqualTo(false));
        assertThat(items(json(api.adminUsers(owner.token(), Map.of("username", owner.user().username())))))
                .filteredOn(item -> item.get("username").equals(owner.user().username())).singleElement()
                .satisfies(item -> assertThat(item).containsEntry("role", "ADMIN").containsEntry("superAdmin", true));
        assertThat(items(json(api.adminUsers(owner.token(), Map.of("username", prefix, "role", "CUSTOMER")))))
                .extracting(item -> item.get("username")).containsExactly(customer.username());
        assertThat(json(api.adminUser(owner.token(), api.userId(owner.user()))))
                .containsEntry("superAdmin", true).containsEntry("self", true)
                .containsEntry("assignableRoles", List.of());
    }

    @Test
    void theUserListAndRoleHistoryStayBounded() throws Exception {
        actorlessHistoryIsStillRead();

        String prefix = prefix();
        for (int index = 0; index < 21; index++) {
            named(prefix + "_" + String.format("%02d", index));
        }
        User target = named(prefix + "_target");
        UUID targetId = api.userId(target);
        // Twenty older changes, one a minute, so the counted change is the twenty-first of this User.
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        for (int minutes = 1; minutes <= 20; minutes++) {
            boolean demotion = minutes % 2 == 1;
            api.database().update("INSERT INTO user_role_changes (id, occurred_at, target_user_id, old_role, new_role) "
                    + "VALUES (?, ?, ?, ?, ?)", UUID.randomUUID(), Timestamp.from(now.minus(minutes, ChronoUnit.MINUTES)),
                    targetId, demotion ? "MODERATOR" : "CUSTOMER", demotion ? "CUSTOMER" : "MODERATOR");
        }

        var statistics = api.app().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        HttpResponse<String> command;
        try {
            statistics.clear();
            assertThat(api.adminUsers(owner.token(), Map.of("username", prefix, "size", 1)).statusCode())
                    .isEqualTo(200);
            long one = statistics.getPrepareStatementCount();
            statistics.clear();
            assertThat(items(json(api.adminUsers(owner.token(), Map.of("username", prefix, "size", 20))))).hasSize(20);
            long twenty = statistics.getPrepareStatementCount();
            assertThat(twenty).as("a page hydrates roles in batches, without per-User queries")
                    .isLessThanOrEqualTo(one + 1);
            assertThat(twenty).isLessThanOrEqualTo(12);
            statistics.clear();
            command = api.putRole(owner.token(), targetId, "DELIVERY_PERSON", 0);
            assertThat(command.statusCode()).isEqualTo(200);
            assertThat(statistics.getPrepareStatementCount()).as("statements of a role change")
                    .isLessThanOrEqualTo(20);
        } finally {
            statistics.setStatisticsEnabled(false);
        }

        // E2E-08-28: only the twenty latest changes are read, newest first.
        List<Instant> older = IntStream.rangeClosed(1, 19)
                .mapToObj(minutes -> now.minus(minutes, ChronoUnit.MINUTES)).toList();
        for (var read : List.of(command, api.adminUser(owner.token(), targetId))) {
            var changes = roleChanges(read);
            assertThat(changes).hasSize(20);
            assertThat(changes.getFirst()).containsOnlyKeys("occurredAt", "actorUsername", "oldRole", "newRole")
                    .containsEntry("oldRole", "CUSTOMER")
                    .containsEntry("newRole", "DELIVERY_PERSON")
                    .containsEntry("actorUsername", owner.user().username());
            var times = changes.stream().map(change -> Instant.parse((String) change.get("occurredAt"))).toList();
            assertThat(times.getFirst()).isAfter(times.get(1));
            assertThat(times.subList(1, 20)).as("the nineteen latest older changes, without the oldest")
                    .isEqualTo(older);
        }
        assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ?",
                Long.class, targetId)).isEqualTo(21);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource
    void aFailedAuditOrRevocationRollsBackTheRoleChangeAndTheRetryAppliesOnce(String table, String event,
                                                                              String condition) throws Exception {
        User target = api.registered();
        UUID id = api.userId(target);
        Session first = api.signIn(target);
        Session second = api.signIn(target);

        try (var failure = failWrite(table, event, condition)) {
            assertError(api.putRole(admin.token(), id, "MODERATOR", 0), 500, "INTERNAL_ERROR");
        }

        assertThat(json(api.adminUser(admin.token(), id))).containsEntry("role", "CUSTOMER");
        assertThat(api.database().single("SELECT roles_version FROM users WHERE id = ?", Long.class, id)).isZero();
        assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ?",
                Long.class, id)).isZero();
        assertThat(api.revoked(target, RevocationReason.ROLE_CHANGED)).isZero();
        assertThat(api.profile(first.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.profile(second.accessToken()).statusCode()).isEqualTo(200);

        assertThat(api.putRole(admin.token(), id, "MODERATOR", 0).statusCode()).isEqualTo(200);
        assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ?",
                Long.class, id)).isOne();
        assertThat(api.revoked(target, RevocationReason.ROLE_CHANGED)).isEqualTo(2);
    }

    static Stream<Arguments> aFailedAuditOrRevocationRollsBackTheRoleChangeAndTheRetryAppliesOnce() {
        return Stream.of(arguments("user_role_changes", "INSERT", "TRUE"),
                arguments("user_sessions", "UPDATE", "NEW.revoked_reason = 'role-changed'"));
    }

    /** E2E-08: a history row outlives its actor; the role read still returns it, without a name. */
    private void actorlessHistoryIsStillRead() throws Exception {
        StaffSession actor = api.signedInAdmin();
        UUID targetId = api.userId(api.registered());
        assertThat(api.putRole(actor.token(), targetId, "MODERATOR", 0).statusCode()).isEqualTo(200);
        assertThat(api.database().update("DELETE FROM users WHERE id = ?", api.userId(actor.user()))).isOne();

        var read = api.adminUser(owner.token(), targetId);

        assertThat(read.statusCode()).as("a role history row whose actor no longer exists").isEqualTo(200);
        assertThat(roleChanges(read)).as("a role history row whose actor no longer exists").singleElement()
                .satisfies(change -> assertThat(change).containsEntry("actorUsername", null)
                        .containsEntry("oldRole", "CUSTOMER").containsEntry("newRole", "MODERATOR"));
    }

    /** An ordinary trigger fails the targeted SQL statement, rather than waiting until commit. */
    private AutoCloseable failWrite(String table, String event, String condition) throws Exception {
        String marker = api.track("synthetic-role-write-failure-" + UUID.randomUUID());
        api.database().update("CREATE FUNCTION fail_role_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF "
                + condition + " THEN RAISE EXCEPTION '" + marker + "'; END IF; RETURN NEW; END $$");
        api.database().update("CREATE TRIGGER fail_role_write AFTER " + event + " ON " + table
                + " FOR EACH ROW EXECUTE FUNCTION fail_role_write()");
        return () -> {
            api.database().update("DROP TRIGGER fail_role_write ON " + table);
            api.database().update("DROP FUNCTION fail_role_write()");
        };
    }

    /** One change by the super admin; returns the history row it must leave. */
    private String changeByOwner(UUID id, String from, String to, long version) throws Exception {
        var response = api.putRole(owner.token(), id, to, version);
        assertThat(response.statusCode()).as(from + " to " + to).isEqualTo(200);
        return historyRow(from, to, owner, response);
    }

    private String historyRow(String from, String to, StaffSession actor, HttpResponse<String> response)
            throws Exception {
        return from + "->" + to + " by " + api.userId(actor.user()) + " in "
                + response.headers().firstValue("X-Request-ID").orElseThrow();
    }

    private Session freshSignIn(User user, String role) throws Exception {
        Session session = api.signIn(user);
        assertThat(session.user()).isEqualTo(user.profile(role));
        assertThat(json(api.profile(session.accessToken()))).isEqualTo(user.profile(role));
        Session refreshed = api.session(api.refresh(session.refreshToken()));
        assertThat(refreshed.user()).isEqualTo(user.profile(role));
        return refreshed;
    }

    private void assertEnded(String which, Session session) throws Exception {
        var access = api.profile(session.accessToken());
        assertThat(access.statusCode()).as("access token of the " + which).isEqualTo(401);
        assertError(access, 401, "AUTHENTICATION_REQUIRED");
        var refresh = api.refresh(session.refreshToken());
        assertThat(refresh.statusCode()).as("refresh cookie of the " + which).isEqualTo(401);
        assertError(refresh, 401, "AUTHENTICATION_REQUIRED");
    }

    private static String prefix() {
        return "sort" + UUID.randomUUID().toString().substring(0, 8);
    }

    private User named(String name) throws Exception {
        User base = api.newUser();
        return api.register(new User(api.track(name), base.mobile(), base.email(), base.password()));
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> items(Map<String, Object> page) {
        return (List<Map<String, Object>>) page.get("items");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> roleChanges(HttpResponse<String> response) {
        return (List<Map<String, Object>>) json(response).get("roleChanges");
    }

    private static void assertDetail(Map<String, Object> body, UUID id, String username, String role, long version) {
        assertThat(body).containsOnlyKeys("id", "username", "role", "superAdmin", "createdAt",
                "rolesVersion", "self", "assignableRoles", "roleChanges")
                .containsEntry("id", id.toString()).containsEntry("username", username)
                .containsEntry("role", role)
                .containsEntry("self", false).containsEntry("superAdmin", false)
                .containsEntry("assignableRoles", List.of("CUSTOMER", "DELIVERY_PERSON", "MODERATOR"));
        assertThat(((Number) body.get("rolesVersion")).longValue()).isEqualTo(version);
    }
}
