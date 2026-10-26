package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.*;
import java.net.http.HttpResponse;
import java.util.*;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/** Every successful access commits only the accepted metadata, correlated to its response. */
@Tag("integration") @TestInstance(TestInstance.Lifecycle.PER_CLASS) @ExtendWith(OutputCaptureExtension.class)
class AdminProfileAuditIT {
    private final AuthApi api=AuthApi.start();
    private final AuthApi.VerifiedStaff admin;
    AdminProfileAuditIT() throws Exception { admin=api.verifiedSuperAdmin(); }
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }
    @Test void eachSuccessfulReadWritesExactlyOneMetadataOnlyRow() throws Exception {
        var target=api.registered(); UUID actor=api.userId(admin.user()),subject=api.userId(target);
        var detail=api.adminProfile(admin.token(),subject);
        check(detail,actor,subject,"PROFILE_VIEW","PROFILE,ADDRESSES",null,null);
        for(String kind:List.of("USERNAME","MOBILE","EMAIL","NONE")) {
            var filter=new HashMap<String,Object>();
            if(!kind.equals("NONE"))filter.put(kind.toLowerCase(Locale.ROOT),switch(kind){
                case "USERNAME" -> target.username(); case "MOBILE" -> target.mobile(); default -> target.email(); });
            var response=api.profileSearch(admin.token(),filter);
            check(response,actor,null,"PROFILE_SEARCH","SUMMARY",kind.equals("NONE")?null:kind,AdminProfileIT.items(json(response)).size());
        }
    }
    @Test void invalidDeniedAndMissingRequestsWriteNothing() throws Exception {
        var invalid=api.profileSearch(admin.token(),"{\"unknown\":true}"); assertError(invalid,400,"INVALID_REQUEST");
        var missing=api.adminProfile(admin.token(),UUID.randomUUID()); assertError(missing,404,"NOT_FOUND");
        var customer=api.registered(); var denied=api.adminProfile(api.signIn(customer).accessToken(),api.userId(customer));
        assertError(denied,403,"ACCESS_DENIED");
        for(var response:List.of(invalid,missing,denied))assertThat(api.database().single(
                "SELECT count(*) FROM admin_profile_access_events WHERE request_id=?",Long.class,requestId(response))).isZero();
    }
    private void check(HttpResponse<String> response,UUID actor,UUID subject,String kind,String groups,String filter,Integer count) throws Exception {
        assertThat(response.statusCode()).isEqualTo(200); assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        var rows=api.database().query("SELECT id,occurred_at,actor_user_id,subject_user_id,kind,data_groups,filter_kind,result_count,request_id "
                + "FROM admin_profile_access_events WHERE request_id=?",r -> Arrays.asList(r.getObject(1,UUID.class),r.getTimestamp(2).toInstant(),
                r.getObject(3,UUID.class),r.getObject(4,UUID.class),r.getString(5),r.getString(6),r.getString(7),r.getObject(8,Integer.class),r.getString(9)),requestId(response));
        assertThat(rows).hasSize(1); var row=rows.getFirst();
        assertThat(row.get(0)).isInstanceOf(UUID.class); assertThat(row.get(1)).isInstanceOf(java.time.Instant.class);
        assertThat(row.subList(2,9)).containsExactly(actor,subject,kind,groups,filter,count,requestId(response));
        assertThat(api.database().single("SELECT count(*) FROM information_schema.columns WHERE table_schema=? AND table_name='admin_profile_access_events'",Long.class,api.database().schema())).isEqualTo(9);
    }
    private static String requestId(HttpResponse<String> response){return response.headers().firstValue("X-Request-ID").orElseThrow();}
}
