package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.*;
import java.util.*;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/** Real HTTP projections, filters, owner data and atomic audit failure. */
@Tag("integration") @TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AdminProfileIT {
    static final String[] SUMMARY = {"id", "username", "fullName", "role", "accountState", "createdAt"};
    static final String[] DETAIL = {"id", "username", "role", "createdAt", "fullName", "mobile", "mobileVerified",
            "pendingMobile", "email", "dateOfBirth", "accountState", "profileVersion", "addresses"};
    static final String[] ADDRESS = {"id", "label", "recipientName", "mobile", "addressLine", "city", "isDefault"};
    private final AuthApi api = AuthApi.start();
    private final AuthApi.VerifiedStaff admin;
    AdminProfileIT() throws Exception { admin = api.verifiedSuperAdmin(); }
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test void mappingsStayDistinctAndEveryFilterFindsOnlyItsTarget() throws Exception {
        var owner = api.registered(); UUID id = api.userId(owner);
        assertThat(json(api.adminUser(admin.token(), id))).containsOnlyKeys("id", "username", "role", "staffMfa",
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
        for (String suffix : List.of("%","\\")) assertThat(items(json(api.profileSearch(admin.token(),Map.of("username",api.track(prefix + suffix)))))).isEmpty();
        var overflow = api.profileSearch(admin.token(),Map.of("username",prefix,"page",Integer.MAX_VALUE,"size",50));
        assertThat(overflow.statusCode()).isEqualTo(200); var body=json(overflow);
        assertThat(items(body)).isEmpty(); assertThat(((Number)body.get("totalItems")).longValue()).isEqualTo(4);
        assertThat(body).containsEntry("page",Integer.MAX_VALUE).containsEntry("size",50);
        assertThat(api.database().single("SELECT result_count FROM admin_profile_access_events WHERE request_id=?",Integer.class,
                overflow.headers().firstValue("X-Request-ID").orElseThrow())).isZero();
    }

    @Test void detailIncludesOwnerProfilePendingMobileAndZeroOneOrThreeOrderedAddresses() throws Exception {
        var owner=api.registered(); var token=api.signIn(owner).accessToken(); UUID id=api.userId(owner);
        String name=api.track("Synthetic Profile " + UUID.randomUUID()), dob=api.track("1988-03-14");
        assertThat(api.putProfile(token,api.profileEdit(owner,0,name,dob)).statusCode()).isEqualTo(200);
        String pending=api.newUser().mobile(); assertThat(api.stageMobile(token,pending).statusCode()).isEqualTo(202);
        var detail=json(api.adminProfile(admin.token(),id));
        assertThat(detail).containsOnlyKeys(DETAIL).containsEntry("id",id.toString()).containsEntry("username",owner.username())
                .containsEntry("fullName",name).containsEntry("mobile",owner.mobile()).containsEntry("mobileVerified",false)
                .containsEntry("pendingMobile",pending).containsEntry("email",owner.email()).containsEntry("dateOfBirth",dob)
                .containsEntry("profileVersion",1).containsEntry("accountState","ACTIVE").containsEntry("role","CUSTOMER");
        assertThat(detail.get("createdAt")).isInstanceOf(String.class); assertThat(addresses(detail)).isEmpty();
        var ids=new ArrayList<String>(); var fields=new ArrayList<AuthApi.Address>();
        for(int index=0;index<3;index++) {
            UUID addressId=UUID.randomUUID(); ids.add(addressId.toString()); var address=api.newAddress(); fields.add(address);
            assertThat(api.postAddress(token,AuthApi.addressBody(addressId,address,index==1)).statusCode()).isEqualTo(201);
            if(index==0) assertThat(addresses(json(api.adminProfile(admin.token(),id)))).hasSize(1);
        }
        var result=addresses(json(api.adminProfile(admin.token(),id)));
        assertThat(result).hasSize(3).extracting(item -> item.get("id")).containsExactlyElementsOf(ids);
        for(int index=0;index<3;index++) {
            var expected=fields.get(index); assertThat(result.get(index)).containsOnlyKeys(ADDRESS)
                    .containsEntry("label",expected.label()).containsEntry("recipientName",expected.recipientName())
                    .containsEntry("mobile",expected.mobile()).containsEntry("addressLine",expected.addressLine())
                    .containsEntry("city",expected.city()).containsEntry("isDefault",index==1);
        }
        api.accountState(owner,"CLOSURE_REQUESTED");
        assertThat(json(api.adminProfile(admin.token(),id))).containsEntry("accountState","CLOSURE_REQUESTED");
        assertThat(items(json(api.profileSearch(admin.token(),Map.of("username",owner.username()))))).hasSize(1)
                .allSatisfy(item -> assertThat(item).containsEntry("accountState","CLOSURE_REQUESTED"));
        assertThat(items(json(api.profileSearch(admin.token(),Map.of("mobile",pending))))).isEmpty();
    }

    @Test void everyRegisteredRoleAndTheSuperAdminsOwnProfileAreReadable() throws Exception {
        for(String role:List.of("CUSTOMER","DELIVERY_PERSON","MODERATOR","ADMIN")) {
            var user=api.registered(); if(!role.equals("CUSTOMER"))api.grantRole(user,role);
            var response=api.adminProfile(admin.token(),api.userId(user)); assertThat(response.statusCode()).isEqualTo(200);
            assertThat(json(response)).containsOnlyKeys(DETAIL).containsEntry("role",role);
            assertThat(items(json(api.profileSearch(admin.token(),Map.of("username",user.username()))))).hasSize(1)
                    .allSatisfy(item -> assertThat(item).containsEntry("role",role).containsEntry("id",api.userId(user).toString()));
        }
        assertThat(json(api.adminProfile(admin.token(),api.userId(admin.user())))).containsOnlyKeys(DETAIL).containsEntry("role","ADMIN");
    }

    @Test void invalidBodiesAndIdsHaveBoundedErrorsAndNeverCreateAuditRows() throws Exception {
        for(String raw:List.of("null","[]","{","{\"unknown\":true}","{\"username\":null}","{\"username\":1}",
                "{\"username\":\"short\",\"mobile\":\"01700000000\"}","{\"page\":\"0\"}","{\"size\":51}"," ".repeat(17*1024))) {
            var response=api.profileSearch(admin.token(),raw); assertError(response,400,"INVALID_REQUEST"); noAudit(response);
        }
        var nonJson=api.send("POST","/api/admin/users/profile-search",Map.of("Authorization","Bearer " + admin.token(),"Content-Type","text/plain"),"{}");
        assertError(nonJson,400,"INVALID_REQUEST"); noAudit(nonJson);
        var badId=api.send("GET","/api/admin/users/not-a-uuid/profile",Map.of("Authorization","Bearer " + admin.token()),null);
        assertError(badId,400,"INVALID_REQUEST"); noAudit(badId);
    }

    @Test void anAuditCommitFailureReturnsNoProfileAndRollsBackItsRow() throws Exception {
        var owner=api.registered(); UUID id=api.userId(owner); String name=api.track("Private Failure " + UUID.randomUUID());
        assertThat(api.putProfile(api.signIn(owner).accessToken(),api.profileEdit(owner,0,name,api.track("1980-03-14"))).statusCode()).isEqualTo(200);
        java.net.http.HttpResponse<String> response;
        try(var failure=api.failCommitsWhere("admin_profile_access_events","INSERT","true")) {
            response=api.adminProfile(admin.token(),id); assertError(response,500,"INTERNAL_ERROR");
            assertOmits(response,List.of(name,owner.mobile(),owner.email(),owner.password()));
        }
        noAudit(response); assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE subject_user_id=?",Long.class,id)).isZero();
    }
    private void noAudit(java.net.http.HttpResponse<String> response) throws Exception {
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id=?",Long.class,
                response.headers().firstValue("X-Request-ID").orElseThrow())).isZero();
    }
    @SuppressWarnings("unchecked") static List<Map<String,Object>> addresses(Map<String,Object> detail) {
        return (List<Map<String,Object>>)detail.get("addresses");
    }
    @SuppressWarnings("unchecked") static List<Map<String, Object>> items(Map<String, Object> page) {
        return (List<Map<String, Object>>) page.get("items");
    }
}
