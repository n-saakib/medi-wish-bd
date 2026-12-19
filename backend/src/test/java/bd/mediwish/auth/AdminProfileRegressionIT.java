package bd.mediwish.auth;

import bd.mediwish.admin.AdminProfileRules;
import bd.mediwish.user.AccountState;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.*;
import tools.jackson.databind.json.JsonMapper;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;

import static bd.mediwish.testsupport.ApiAssertions.*;
import static bd.mediwish.auth.AdminProfileIT.*;
import static org.assertj.core.api.Assertions.*;

/** Revocation ordering, deletion visibility and adversarial request boundaries over real HTTP. */
@Tag("integration") @Tag("regression") @Tag("security")
@TestInstance(TestInstance.Lifecycle.PER_CLASS) @ExtendWith(OutputCaptureExtension.class)
class AdminProfileRegressionIT {
    private final AuthApi api = AuthApi.start(ConcurrentRoleChangeIT.GatedWrites.class);
    private final ConcurrentRoleChangeIT.Gates gates = api.app().bean(ConcurrentRoleChangeIT.Gates.class);
    private AuthApi.StaffSession owner;
    @BeforeAll void provisionOwner() throws Exception { owner = api.signedInSuperAdmin(); }
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { gates.clear(); api.assertLogsOmitSecrets(output); }

    @Test void demotionRevokesTheAdminAndRepromotionCannotReviveTheOldToken() throws Exception {
        var admin = api.signedInAdmin(); UUID id = api.userId(admin.user());
        UUID target = api.userId(api.registered());
        assertThat(api.putRole(owner.token(), id, "MODERATOR", 0).statusCode()).isEqualTo(200);
        deniedBoth(admin.token(), target, 401, "AUTHENTICATION_REQUIRED");
        var moderator = api.signIn(admin.user());
        deniedBoth(moderator.accessToken(), target, 403, "ACCESS_DENIED");
        assertThat(api.putRole(owner.token(), id, "ADMIN", 1).statusCode()).isEqualTo(200);
        deniedBoth(admin.token(), target, 401, "AUTHENTICATION_REQUIRED");
    }

    @Test void demotionCommittedBeforeAuthenticationDeniesTheWaitingRead() throws Exception {
        var admin = api.signedInAdmin(); UUID id = api.userId(admin.user());
        UUID target = api.userId(api.registered());
        try (var executor = Executors.newVirtualThreadPerTaskExecutor(); var gate = gates.role(id)) {
            var demotion = executor.submit(() -> api.putRole(owner.token(), id, "MODERATOR", 0));
            gate.awaitEntered();
            var read = executor.submit(() -> api.adminProfile(admin.token(), target));
            awaitWaiting("users", "user_sessions"); gate.release();
            assertThat(demotion.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            denied(read.get(15, TimeUnit.SECONDS), 401, "AUTHENTICATION_REQUIRED");
        }
        deniedBoth(admin.token(), target, 401, "AUTHENTICATION_REQUIRED");
    }

    @Test void authenticatedReadFinishesBeforeDemotionAndLaterReadsAreDenied() throws Exception {
        var admin = api.signedInAdmin(); UUID id = api.userId(admin.user());
        UUID target = api.userId(api.registered());
        try (var executor = Executors.newVirtualThreadPerTaskExecutor(); var gate = gates.authentication(id)) {
            var read = executor.submit(() -> api.adminProfile(admin.token(), target)); gate.awaitEntered();
            var demotion = executor.submit(() -> api.putRole(owner.token(), id, "MODERATOR", 0));
            awaitWaiting("users", "user_sessions"); gate.release();
            var response = read.get(15, TimeUnit.SECONDS);
            assertThat(response.statusCode()).isEqualTo(200); assertThat(json(response)).containsOnlyKeys(DETAIL);
            assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id=? AND kind='PROFILE_VIEW'",
                    Long.class, requestId(response))).isOne();
            assertThat(demotion.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
        }
        deniedBoth(admin.token(), target, 401, "AUTHENTICATION_REQUIRED");
    }

    @Test void deletionImmediatelyRemovesTheProfileAndPreservesUnlinkedAudit() throws Exception {
        var subject = api.registered(); UUID id = api.userId(subject);
        var query = Map.<String,Object>of("username", subject.username());
        var search = api.profileSearch(owner.token(), query);
        assertThat(search.statusCode()).isEqualTo(200); assertThat(items(json(search))).hasSize(1);
        var detail = api.adminProfile(owner.token(), id); assertThat(detail.statusCode()).isEqualTo(200);
        api.database().update("DELETE FROM users WHERE id=?", id);
        denied(api.adminProfile(owner.token(), id), 404, "NOT_FOUND");
        var after = api.profileSearch(owner.token(), query);
        assertThat(after.statusCode()).isEqualTo(200); assertThat(items(json(after))).isEmpty();
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id=? "
                + "AND subject_user_id IS NULL AND actor_user_id=?", Long.class,
                requestId(detail), api.userId(owner.user()))).isOne();
    }

    @Test void everyAccountStateRequiresAnExplicitVisibilityDecision() throws Exception {
        String definition = api.database().single("SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                + "WHERE conname = 'ck_users_account_state' AND connamespace = ?::regnamespace",
                String.class, api.database().schema());
        var states = new HashSet<String>(); var matcher = Pattern.compile("'([A-Z_]+)'").matcher(definition);
        while (matcher.find()) states.add(matcher.group(1));
        String reason = "A new account state needs an explicit Admin-profile visibility decision (Ticket 47)";
        // Ticket 47: three states, each classified. CLOSED is a retained tombstone and is hidden on purpose.
        var visible = Set.of("ACTIVE", "CLOSURE_REQUESTED");
        var hidden = Set.of("CLOSED");
        assertThat(states).as(reason).containsExactlyInAnyOrder("ACTIVE", "CLOSURE_REQUESTED", "CLOSED");
        assertThat(Arrays.stream(AccountState.values()).map(Enum::name).toList()).as(reason).containsExactlyInAnyOrderElementsOf(states);
        assertThat(AdminProfileRules.VISIBLE_STATES.stream().map(Enum::name).toList()).as(reason)
                .containsExactlyInAnyOrderElementsOf(visible);
        // Every CHECK state is in exactly one of the two sets, so a fourth state fails here until it is classified.
        assertThat(states).as(reason).allSatisfy(state -> assertThat(visible.contains(state) ^ hidden.contains(state)).isTrue());
        assertThat(AdminProfileRules.VISIBLE_STATES).as("CLOSED is hidden from Admin profile views")
                .doesNotContain(AccountState.CLOSED);
        assertThat(api.staffMe(owner.token()).statusCode()).isEqualTo(200);
    }

    @Test void oversizedAndMalformedBodiesRemainBehindAuthorization() throws Exception {
        var moderator = api.registered(); api.grantRole(moderator, "MODERATOR");
        var session = api.signIn(moderator);
        String body = "{\"username\":\"" + "x".repeat(17 * 1024) + "\"}";
        denied(api.profileSearch(owner.token(), body), 400, "INVALID_REQUEST");
        denied(api.profileSearch(session.accessToken(), body), 403, "ACCESS_DENIED");
        denied(api.profileSearch(owner.token(), "{"), 400, "INVALID_REQUEST");
    }

    @Test void hostileFiltersAreLiteralOrBoundedlyRejected() throws Exception {
        var mapper = JsonMapper.builder().build();
        for (String probe : List.of("%", "_", "\\", "x' or '1'='1")) emptySearch("username", probe);
        emptySearch("email", "x'or'1'='1@example.test");
        for (String probe : List.of("%", "0' or '1'='1")) invalidFilter("mobile", mapper.writeValueAsString(probe));
        invalidFilter("email", "\"missing-at\"");
        for (String field : List.of("username", "mobile", "email")) {
            invalidFilter(field, mapper.writeValueAsString("x".repeat(10_000)));
            for (char control : new char[]{0, 1, '\t', 31, 127})
                invalidFilter(field, mapper.writeValueAsString("prefix" + control + "@example.test"));
            for (String value : List.of("42", "[]", "{}", "null")) invalidFilter(field, value);
        }
    }

    @Test void replayHasIdenticalDataTwoAuditRowsAndNoUnrelatedValues() throws Exception {
        var target = api.registered(); var unrelated = api.registered();
        var body = Map.<String,Object>of("username", target.username());
        var first = api.profileSearch(owner.token(), body); var second = api.profileSearch(owner.token(), body);
        assertThat(first.statusCode()).isEqualTo(200); assertThat(second.statusCode()).isEqualTo(200);
        assertThat(json(first)).isEqualTo(json(second));
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id IN (?,?)",
                Long.class, requestId(first), requestId(second))).isEqualTo(2);
        var detail = api.adminProfile(owner.token(), api.userId(target));
        assertThat(detail.statusCode()).isEqualTo(200);
        for (var response : List.of(first, second, detail))
            assertOmits(response, List.of(target.password(), owner.token(), unrelated.username(), unrelated.mobile(),
                    unrelated.email(), unrelated.password(), "passwordHash"));
    }

    private void emptySearch(String field, String value) throws Exception {
        var response = api.profileSearch(owner.token(), Map.of(field, value));
        assertThat(response.statusCode()).isEqualTo(200); assertThat(items(json(response))).isEmpty();
    }
    private void invalidFilter(String field, String value) throws Exception {
        denied(api.profileSearch(owner.token(), "{\"" + field + "\":" + value + "}"), 400, "INVALID_REQUEST");
    }
    private void deniedBoth(String token, UUID target, int status, String code) throws Exception {
        denied(api.adminProfile(token, target), status, code);
        denied(api.profileSearch(token, Map.of("username", "missing")), status, code);
    }
    private void denied(HttpResponse<String> response, int status, String code) throws Exception {
        assertError(response, status, code);
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id=?",
                Long.class, requestId(response))).isZero();
    }
    private String requestId(HttpResponse<String> response) { return response.headers().firstValue("X-Request-ID").orElseThrow(); }
    private void awaitWaiting(String table, String excludedTable) throws Exception {
        assertThat(waitingForLock(table, excludedTable)).as("the competing transaction waited on the expected row lock").isTrue();
    }
    private boolean waitingForLock(String table, String excludedTable) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(3).toNanos();
        do {
            long waiting = api.database().single("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND usename = current_user AND wait_event_type = 'Lock' AND query LIKE ? AND query LIKE ? "
                    + "AND query NOT LIKE ?", Long.class, "%" + api.database().schema() + "%", "%" + table + "%",
                    excludedTable == null ? "%not_a_real_table_name%" : "%" + excludedTable + "%");
            if (waiting >= 1) return true;
            Thread.sleep(10);
        } while (System.nanoTime() < deadline);
        return false;
    }
}