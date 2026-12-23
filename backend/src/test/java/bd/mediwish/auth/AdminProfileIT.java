package bd.mediwish.auth;

import bd.mediwish.admin.AdminProfileReadRepository;
import bd.mediwish.admin.AdminProfileRules;
import bd.mediwish.user.AccountState;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.resource.jdbc.spi.StatementInspector;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.hibernate.autoconfigure.HibernatePropertiesCustomizer;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.*;
import org.springframework.context.annotation.Bean;
import org.springframework.data.domain.PageRequest;

import java.net.http.HttpResponse;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;

import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/**
 * Admin profile search and detail over real HTTP and PostgreSQL: projections, literal filters, owner data, the
 * metadata-only access audit, visible account states, the tables read and bounded statement counts.
 */
@Tag("integration") @Tag("security") @Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AdminProfileIT {
    static final String[] SUMMARY = {"id", "username", "fullName", "role", "accountState", "createdAt"};
    static final String[] DETAIL = {"id", "username", "role", "createdAt", "fullName", "mobile", "email",
            "dateOfBirth", "accountState", "profileVersion", "addresses"};
    static final String[] ADDRESS = {"id", "label", "recipientName", "mobile", "addressLine", "city", "isDefault"};
    private final AuthApi api = AuthApi.start(SqlCaptureConfiguration.class);
    private AuthApi.StaffSession admin;
    @BeforeAll void provisionOwner() throws Exception { admin = api.signedInSuperAdmin(); }
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test void mappingsStayDistinctAndEveryFilterFindsOnlyItsTarget() throws Exception {
        var owner = api.registered(); UUID id = api.userId(owner);
        assertThat(json(api.adminUser(admin.token(), id))).containsOnlyKeys("id", "username", "role",
                "superAdmin", "createdAt", "rolesVersion", "self", "assignableRoles", "roleChanges");
        assertThat(json(api.adminProfile(admin.token(), id))).containsOnlyKeys(DETAIL);
        for (var filter : List.of(Map.of("username", api.track(owner.username().toUpperCase())),
                Map.of("mobile", api.track(" " + owner.mobile() + " ")),
                Map.of("email", api.track(owner.email().toUpperCase())))) {
            var response = api.profileSearch(admin.token(), new HashMap<>(filter));
            assertThat(response.statusCode()).isEqualTo(200);
            var page = json(response);
            assertThat(page).containsOnlyKeys("items", "page", "size", "totalItems");
            assertThat(items(page)).hasSize(1).allSatisfy(item -> assertThat(item).containsOnlyKeys(SUMMARY)
                    .containsEntry("id", id.toString()).containsEntry("username", owner.username()));
            assertThat(((Number) page.get("totalItems")).longValue()).isOne();
        }
        for (var filter : List.of(Map.of("username", api.track("absent_" + UUID.randomUUID())),
                Map.of("mobile", api.newUser().mobile()), Map.of("email", api.newUser().email()))) {
            var page = json(api.profileSearch(admin.token(), new HashMap<>(filter)));
            assertThat(items(page)).isEmpty(); assertThat(((Number) page.get("totalItems")).longValue()).isZero();
        }
    }

    @Test void paginationIsLiteralByteOrderedAndOverflowReturnsTheRealTotal() throws Exception {
        String prefix = api.track("page" + UUID.randomUUID().toString().substring(0,8));
        for (String suffix : List.of(".ab", ".a_", ".a0", ".a.b")) {
            var base = api.newUser(); api.register(new AuthApi.User(api.track(prefix + suffix),base.mobile(),base.email(),base.password()));
        }
        var page = json(api.profileSearch(admin.token(), Map.of("username",prefix,"size",2)));
        assertThat(items(page)).extracting(item -> item.get("username")).containsExactly(prefix + ".a.b",prefix + ".a0");
        assertThat(((Number)page.get("totalItems")).longValue()).isEqualTo(4);
        assertThat(items(json(api.profileSearch(admin.token(),Map.of("username",prefix,"size",2,"page",1)))))
                .extracting(item -> item.get("username")).containsExactly(prefix + ".a_",prefix + ".ab");
        assertThat(items(json(api.profileSearch(admin.token(),Map.of("username",api.track(prefix + ".a_"))))))
                .extracting(item -> item.get("username")).containsExactly(prefix + ".a_");
        for (String probe : List.of(prefix + "%", prefix + "\\", "%", "_", "\\", "x' or '1'='1",
                api.track("বাংলাদেশের গ্রাহক"))) {
            var response = api.profileSearch(admin.token(), Map.of("username", probe));
            assertThat(response.statusCode()).as("literal probe " + probe).isEqualTo(200);
            assertThat(items(json(response))).as("literal probe " + probe).isEmpty();
        }
        var quotedEmail = api.profileSearch(admin.token(), Map.of("email", "x'or'1'='1@example.test"));
        assertThat(quotedEmail.statusCode()).as("literal email probe").isEqualTo(200);
        assertThat(items(json(quotedEmail))).as("literal email probe").isEmpty();
        assertError(api.profileSearch(admin.token(), Map.of("username", prefix + (char) 1)), 400, "INVALID_REQUEST");
        var overflow = api.profileSearch(admin.token(),Map.of("username",prefix,"page",Integer.MAX_VALUE,"size",50));
        assertThat(overflow.statusCode()).isEqualTo(200); var body=json(overflow);
        assertThat(items(body)).isEmpty(); assertThat(((Number)body.get("totalItems")).longValue()).isEqualTo(4);
        assertThat(body).containsEntry("page",Integer.MAX_VALUE).containsEntry("size",50);
        assertThat(api.database().single("SELECT result_count FROM admin_profile_access_events WHERE request_id=?",Integer.class,
                requestId(overflow))).isZero();
    }

    @Test void detailIncludesOwnerProfileAndZeroOneOrThreeOrderedAddresses() throws Exception {
        var closing = api.signedInAdmin(); api.accountState(closing.user(), "CLOSURE_REQUESTED");

        var courier = api.registered(); api.grantRole(courier, "DELIVERY_PERSON");
        assertDetail(closing.token(), courier, "DELIVERY_PERSON", null, null, 0, List.of(), List.of(), -1);
        var search = api.profileSearch(closing.token(), Map.of("username", courier.username()));
        assertThat(search.statusCode()).isEqualTo(200); assertThat(items(json(search))).hasSize(1);
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id=?",
                Long.class, requestId(search))).as("an Admin whose closure is requested still searches").isOne();

        String ownName = api.track("Owner Profile " + UUID.randomUUID()), ownBirth = api.track("1980-07-01");
        assertThat(api.putProfile(admin.token(), api.profileEdit(admin.user(), 0, ownName, ownBirth)).statusCode()).isEqualTo(200);
        var own = api.newAddress(); UUID ownAddress = UUID.randomUUID();
        assertThat(api.postAddress(admin.token(), AuthApi.addressBody(ownAddress, own, false)).statusCode()).isEqualTo(201);
        assertDetail(admin.token(), admin.user(), "ADMIN", ownName, ownBirth, 1, List.of(ownAddress), List.of(own), 0);

        var owner = api.registered(); var token = api.signIn(owner).accessToken();
        String name = api.track("বাংলাদেশের গ্রাহক " + UUID.randomUUID()), dob = api.track("1988-03-14");
        assertThat(api.putProfile(token, api.profileEdit(owner, 0, name, dob)).statusCode()).isEqualTo(200);
        var ids = new ArrayList<UUID>(); var fields = new ArrayList<AuthApi.Address>();
        for (int index = 0; index < 3; index++) {
            var seed = api.newAddress();
            var address = new AuthApi.Address(seed.label(), api.track("বাংলাদেশের প্রাপক " + index), seed.mobile(),
                    api.track("বাড়ি দশ সড়ক বিশ " + index), api.track("ঢাকা শহর বাংলাদেশ"));
            UUID addressId = UUID.randomUUID(); ids.add(addressId); fields.add(address);
            assertThat(api.postAddress(token, AuthApi.addressBody(addressId, address, index == 1)).statusCode()).isEqualTo(201);
        }
        assertDetail(admin.token(), owner, "CUSTOMER", name, dob, 1, ids, fields, 1);
    }

    private void assertDetail(String reader, AuthApi.User user, String role, String name, String dob, int version,
                              List<UUID> ids, List<AuthApi.Address> fields, int defaultIndex) throws Exception {
        UUID id = api.userId(user);
        var response = api.adminProfile(reader, id);
        assertThat(response.statusCode()).as(role).isEqualTo(200);
        var detail = json(response);
        assertThat(detail).as(role).containsOnlyKeys(DETAIL).containsEntry("id", id.toString())
                .containsEntry("username", user.username()).containsEntry("role", role).containsEntry("fullName", name)
                .containsEntry("mobile", user.mobile()).containsEntry("email", user.email())
                .containsEntry("dateOfBirth", dob).containsEntry("profileVersion", version)
                .containsEntry("accountState", "ACTIVE");
        assertThat(detail.get("createdAt")).isInstanceOf(String.class);
        var found = addresses(detail);
        assertThat(found).as(role + " addresses in order").extracting(item -> item.get("id"))
                .containsExactlyElementsOf(ids.stream().map(UUID::toString).toList());
        for (int index = 0; index < ids.size(); index++) {
            var expected = fields.get(index);
            assertThat(found.get(index)).containsOnlyKeys(ADDRESS)
                    .containsEntry("label", expected.label()).containsEntry("recipientName", expected.recipientName())
                    .containsEntry("mobile", expected.mobile()).containsEntry("addressLine", expected.addressLine())
                    .containsEntry("city", expected.city()).containsEntry("isDefault", index == defaultIndex);
        }
        assertThat(items(json(api.profileSearch(reader, Map.of("username", user.username()))))).hasSize(1)
                .allSatisfy(item -> assertThat(item).containsEntry("role", role).containsEntry("id", id.toString()));
    }

    @Test void invalidDeniedAndMissingRequestsAreBoundedAndWriteNoAuditRow() throws Exception {
        var moderator = api.registered(); api.grantRole(moderator, "MODERATOR");
        String token = api.signIn(moderator).accessToken();
        UUID real = api.userId(api.registered());
        String count = "SELECT count(*) FROM admin_profile_access_events";
        long before = api.database().single(count, Long.class);

        refused(api.profileSearch(admin.token(), "{"), 400, "INVALID_REQUEST");
        refused(api.profileSearch(admin.token(), "{\"unknown\":true}"), 400, "INVALID_REQUEST");
        refused(api.send("GET", "/api/admin/users/not-a-uuid/profile", Map.of("Authorization", "Bearer " + admin.token()), null),
                400, "INVALID_REQUEST");
        refused(api.adminProfile(admin.token(), UUID.randomUUID()), 404, "NOT_FOUND");
        var existing = refused(api.adminProfile(token, real), 403, "ACCESS_DENIED");
        var guessed = refused(api.adminProfile(token, UUID.randomUUID()), 403, "ACCESS_DENIED");
        assertThat(guessed).as("a real and a guessed ID look the same").isEqualTo(existing);
        refused(api.adminProfile(token, api.userId(moderator)), 403, "ACCESS_DENIED");

        assertThat(api.database().single(count, Long.class)).isEqualTo(before);
    }

    private Map<String, Object> refused(HttpResponse<String> response, int status, String code) throws Exception {
        assertError(response, status, code);
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id=?",
                Long.class, requestId(response))).isZero();
        var body = new HashMap<>(json(response)); body.remove("requestId");
        return body;
    }

    @Test void eachSuccessfulReadWritesExactlyOneMetadataOnlyRow() throws Exception {
        var target = api.registered(); var unrelated = api.registered();
        UUID actor = api.userId(admin.user()), subject = api.userId(target);
        var detail = api.adminProfile(admin.token(), subject);
        check(detail, actor, subject, "PROFILE_VIEW", "PROFILE,ADDRESSES", null, null);
        var responses = new ArrayList<HttpResponse<String>>(List.of(detail));
        for (String kind : List.of("USERNAME", "MOBILE", "EMAIL", "NONE")) {
            var filter = new HashMap<String, Object>();
            if (!kind.equals("NONE")) filter.put(kind.toLowerCase(Locale.ROOT), switch (kind) {
                case "USERNAME" -> target.username(); case "MOBILE" -> target.mobile(); default -> target.email(); });
            var response = api.profileSearch(admin.token(), filter);
            check(response, actor, null, "PROFILE_SEARCH", "SUMMARY", kind.equals("NONE") ? null : kind,
                    items(json(response)).size());
            if (!kind.equals("NONE")) responses.add(response);
        }
        // the same search sent again: the same data and a row of its own
        var again = api.profileSearch(admin.token(), Map.of("username", target.username()));
        check(again, actor, null, "PROFILE_SEARCH", "SUMMARY", "USERNAME", 1);
        assertThat(json(again)).isEqualTo(json(responses.get(1)));
        responses.add(again);
        for (var response : responses) assertOmits(response, List.of(target.password(), admin.token(), unrelated.username(),
                unrelated.mobile(), unrelated.email(), unrelated.password(), "passwordHash"));
    }

    private void check(HttpResponse<String> response, UUID actor, UUID subject, String kind, String groups, String filter,
                       Integer count) throws Exception {
        assertThat(response.statusCode()).isEqualTo(200); assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        var rows = api.database().query("SELECT id,occurred_at,actor_user_id,subject_user_id,kind,data_groups,filter_kind,result_count,request_id "
                + "FROM admin_profile_access_events WHERE request_id=?", r -> Arrays.asList(r.getObject(1, UUID.class), r.getTimestamp(2).toInstant(),
                r.getObject(3, UUID.class), r.getObject(4, UUID.class), r.getString(5), r.getString(6), r.getString(7), r.getObject(8, Integer.class), r.getString(9)), requestId(response));
        assertThat(rows).hasSize(1); var row = rows.getFirst();
        assertThat(row.get(0)).isInstanceOf(UUID.class); assertThat(row.get(1)).isInstanceOf(java.time.Instant.class);
        assertThat(row.subList(2, 9)).containsExactly(actor, subject, kind, groups, filter, count, requestId(response));
        assertThat(api.database().single("SELECT count(*) FROM information_schema.columns WHERE table_schema=? AND table_name='admin_profile_access_events'", Long.class, api.database().schema())).isEqualTo(9);
    }

    /** Ticket 47. */
    @Test void onlyExplicitlyVisibleAccountStatesAppear() throws Exception {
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

        var reads = api.app().bean(AdminProfileReadRepository.class);
        var target = api.registered();
        UUID id = api.userId(target);
        api.accountState(target, "CLOSURE_REQUESTED");
        assertThat(reads.profile(id, List.of(AccountState.ACTIVE))).isEmpty();
        assertThat(reads.summaries(List.of(id), List.of(AccountState.ACTIVE))).isEmpty();
        assertThat(reads.searchIds(List.of("ACTIVE"), target.username(), null, null, PageRequest.of(0, 20))
                .getTotalElements()).isZero();
        assertThat(reads.profile(id, AdminProfileRules.VISIBLE_STATES)).isPresent();
        assertThat(reads.summaries(List.of(id), AdminProfileRules.VISIBLE_STATES)).hasSize(1);
        assertThat(reads.searchIds(List.of("ACTIVE", "CLOSURE_REQUESTED"), target.username(), null, null, PageRequest.of(0, 20))
                .getTotalElements()).isEqualTo(1);

        assertThat(json(api.adminProfile(admin.token(), id))).containsEntry("accountState", "CLOSURE_REQUESTED");
        assertThat(items(json(api.profileSearch(admin.token(), Map.of("username", target.username()))))).hasSize(1)
                .allSatisfy(item -> assertThat(item).containsEntry("accountState", "CLOSURE_REQUESTED"));
    }

    @Test void anAuditCommitFailureReturnsNoProfileAndRollsBackItsRow() throws Exception {
        var owner=api.registered(); UUID id=api.userId(owner); String name=api.track("Private Failure " + UUID.randomUUID());
        assertThat(api.putProfile(api.signIn(owner).accessToken(),api.profileEdit(owner,0,name,api.track("1980-03-14"))).statusCode()).isEqualTo(200);
        HttpResponse<String> response;
        try(var failure=api.failCommitsWhere("admin_profile_access_events","INSERT","true")) {
            response=api.adminProfile(admin.token(),id); assertError(response,500,"INTERNAL_ERROR");
            assertOmits(response,List.of(name,owner.mobile(),owner.email(),owner.password()));
        }
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id=?",Long.class,requestId(response))).isZero();
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE subject_user_id=?",Long.class,id)).isZero();
    }

    @Test void deletionImmediatelyRemovesTheProfileAndPreservesUnlinkedAudit() throws Exception {
        var subject = api.registered(); UUID id = api.userId(subject);
        var query = Map.<String,Object>of("username", subject.username());
        var search = api.profileSearch(admin.token(), query);
        assertThat(search.statusCode()).isEqualTo(200); assertThat(items(json(search))).hasSize(1);
        var detail = api.adminProfile(admin.token(), id); assertThat(detail.statusCode()).isEqualTo(200);
        api.database().update("DELETE FROM users WHERE id=?", id);
        refused(api.adminProfile(admin.token(), id), 404, "NOT_FOUND");
        var after = api.profileSearch(admin.token(), query);
        assertThat(after.statusCode()).isEqualTo(200); assertThat(items(json(after))).isEmpty();
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id=? "
                + "AND subject_user_id IS NULL AND actor_user_id=?", Long.class,
                requestId(detail), api.userId(admin.user()))).isOne();
    }

    /** Pins profile data access to the accepted tables, with the authenticated-request baseline removed. */
    @Test void searchAndDetailReadOnlyProfileTablesAndInsertOnlyAccessMetadata() throws Exception {
        var reader=api.signedInAdmin(); var target=api.registered(); UUID id=api.userId(target);
        var capture=api.app().bean(SqlCapture.class); capture.sql.clear();
        assertThat(api.staffMe(reader.token()).statusCode()).isEqualTo(200); var baseline=tables(capture.sql);
        for(boolean search:List.of(true,false)) {
            capture.sql.clear();
            var response=search?api.profileSearch(reader.token(),Map.of("username",target.username())):api.adminProfile(reader.token(),id);
            assertThat(response.statusCode()).isEqualTo(200); var statements=List.copyOf(capture.sql);
            var found=tables(statements); var added=new HashSet<>(found); added.removeAll(baseline);
            assertThat(added).isSubsetOf("users","user_roles","saved_addresses","admin_profile_access_events");
            assertThat(found).noneMatch(name -> name.contains("order")||name.contains("guest"));
            var writes=statements.stream().filter(sql -> sql.startsWith("insert ")||sql.startsWith("update ")||sql.startsWith("delete ")).toList();
            assertThat(writes).hasSize(1).allSatisfy(sql -> assertThat(sql).matches("insert into (?:[a-z0-9_]+\\.)?admin_profile_access_events.*"));
            assertThat(found).contains("admin_profile_access_events");
            if(search)assertThat(found).contains("users","user_roles");
            else assertThat(found).contains("users","user_roles","saved_addresses");
        }
    }

    /** Request-wide statement bounds, independent of full page size and saved-address count. */
    @Test void fullPagesAndAddressBooksHaveConstantBoundedStatementCounts() throws Exception {
        var reader = api.signedInAdmin();
        var owner = api.registered();
        String ownerToken = api.signIn(owner).accessToken();
        UUID ownerId = api.userId(owner);
        String prefix = api.track("perf" + UUID.randomUUID().toString().substring(0, 8));
        String mobilePrefix = "016" + String.format(Locale.ROOT, "%05d", ThreadLocalRandom.current().nextInt(100_000));
        String verifier = api.track("synthetic-performance-verifier-" + UUID.randomUUID());
        assertThat(api.database().update("""
                WITH seeded AS (
                  INSERT INTO users(id,username,mobile,email,password_hash,created_at)
                  SELECT gen_random_uuid(), ? || lpad(n::text,3,'0'), ? || lpad(n::text,3,'0'),
                         ? || n::text || '@example.test', ?, now()
                  FROM generate_series(1,60) AS series(n)
                  RETURNING id
                )
                INSERT INTO user_roles(user_id,role) SELECT id,'CUSTOMER' FROM seeded
                """, prefix, mobilePrefix, prefix, verifier)).isEqualTo(60);
        String mobile = api.track(mobilePrefix + "001");
        String email = api.track(prefix + "1@example.test");
        var statistics = api.app().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        boolean originallyEnabled = statistics.isStatisticsEnabled();
        long[] fullPages = new long[3];
        try {
            statistics.setStatisticsEnabled(true);
            var sizes = List.of(1, 20, 50);
            for (int index = 0; index < sizes.size(); index++) {
                int size = sizes.get(index);
                statistics.clear();
                var response = api.profileSearch(reader.token(), Map.of("username", prefix, "size", size));
                fullPages[index] = statistics.getPrepareStatementCount();
                assertThat(response.statusCode()).isEqualTo(200);
                assertThat(items(json(response))).hasSize(size);
                assertThat(((Number) json(response).get("totalItems")).longValue()).isEqualTo(60);
                assertThat(fullPages[index]).as("full-page request statement count").isPositive().isLessThanOrEqualTo(12);
            }
            assertThat(fullPages[1]).as("size 20 uses the same statements as size 1").isEqualTo(fullPages[0]);
            assertThat(fullPages[2]).as("size 50 uses the same statements as size 1").isEqualTo(fullPages[0]);

            statistics.clear();
            var mobileResponse = api.profileSearch(reader.token(), Map.of("mobile", mobile));
            long mobileCount = statistics.getPrepareStatementCount();
            assertThat(mobileResponse.statusCode()).isEqualTo(200);
            assertThat(items(json(mobileResponse))).hasSize(1);
            assertThat(mobileCount).as("exact mobile request statement count").isPositive().isLessThanOrEqualTo(12);

            statistics.clear();
            var emailResponse = api.profileSearch(reader.token(), Map.of("email", email));
            long emailCount = statistics.getPrepareStatementCount();
            assertThat(emailResponse.statusCode()).isEqualTo(200);
            assertThat(items(json(emailResponse))).hasSize(1);
            assertThat(emailCount).as("exact email request statement count").isPositive().isLessThanOrEqualTo(12);

            statistics.clear();
            var emptyResponse = api.adminProfile(reader.token(), ownerId);
            long emptyBook = statistics.getPrepareStatementCount();
            assertThat(emptyResponse.statusCode()).isEqualTo(200);
            assertThat(addresses(json(emptyResponse))).isEmpty();
            assertThat(emptyBook).as("empty address book request statement count").isPositive().isLessThanOrEqualTo(12);

            statistics.setStatisticsEnabled(false);
            for (int index = 0; index < 3; index++) {
                assertThat(api.postAddress(ownerToken, AuthApi.addressBody(UUID.randomUUID(), api.newAddress(), index == 1))
                        .statusCode()).isEqualTo(201);
            }
            statistics.setStatisticsEnabled(true);
            statistics.clear();
            var threeResponse = api.adminProfile(reader.token(), ownerId);
            long threeAddresses = statistics.getPrepareStatementCount();
            assertThat(threeResponse.statusCode()).isEqualTo(200);
            assertThat(addresses(json(threeResponse))).hasSize(3);
            assertThat(threeAddresses).as("three-address request statement count").isPositive().isLessThanOrEqualTo(12)
                    .isEqualTo(emptyBook);
        } finally {
            statistics.setStatisticsEnabled(originallyEnabled);
        }
    }

    private static String requestId(HttpResponse<String> response) {
        return response.headers().firstValue("X-Request-ID").orElseThrow();
    }
    private static Set<String> tables(List<String> statements) {
        var pattern=Pattern.compile("(?:from|join|into|update)\\s+(?:[a-z0-9_]+\\.)?([a-z0-9_]+)"); var tables=new HashSet<String>();
        for(String sql:statements){var matcher=pattern.matcher(sql); while(matcher.find())tables.add(matcher.group(1));} return tables;
    }
    static final class SqlCapture implements StatementInspector {
        final List<String> sql=new CopyOnWriteArrayList<>();
        @Override public String inspect(String statement){sql.add(statement.toLowerCase(Locale.ROOT)); return statement;}
    }
    @TestConfiguration(proxyBeanMethods=false) static class SqlCaptureConfiguration {
        @Bean SqlCapture sqlCapture(){return new SqlCapture();}
        @Bean HibernatePropertiesCustomizer captureStatements(SqlCapture capture){return properties -> properties.put("hibernate.session_factory.statement_inspector",capture);}
    }
    @SuppressWarnings("unchecked") static List<Map<String,Object>> addresses(Map<String,Object> detail) {
        return (List<Map<String,Object>>)detail.get("addresses");
    }
    @SuppressWarnings("unchecked") static List<Map<String, Object>> items(Map<String, Object> page) {
        return (List<Map<String, Object>>) page.get("items");
    }
}
