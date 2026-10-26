package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.*;
import java.net.http.HttpResponse;
import java.util.*;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/** All real actor states deny both routes without revealing target existence or writing audit. */
@Tag("integration") @Tag("security") @Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS) @ExtendWith(OutputCaptureExtension.class)
class AdminProfilePermissionIT {
    private final AuthApi api = AuthApi.start();
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @ParameterizedTest @ValueSource(strings={"CUSTOMER_SELF","CUSTOMER_OTHER","DELIVERY_PERSON","MODERATOR_VERIFIED",
            "ADMIN_ENROLLMENT_REQUIRED","MODERATOR_ENROLLMENT_REQUIRED","ADMIN_VERIFICATION_REQUIRED",
            "MODERATOR_VERIFICATION_REQUIRED","ADMIN_REPLACEMENT_REQUIRED","MODERATOR_REPLACEMENT_REQUIRED",
            "ANONYMOUS","MALFORMED","REVOKED"})
    void deniedActorsCannotDistinguishRealAndGuessedIds(String actor) throws Exception {
        var user = api.registered();
        UUID real = actor.equals("CUSTOMER_SELF") ? api.userId(user) : api.userId(api.registered());
        String token = null; int status = 403; String code = "ACCESS_DENIED";
        if (actor.equals("ANONYMOUS")) { status = 401; code = "AUTHENTICATION_REQUIRED"; }
        else if (actor.equals("MALFORMED")) { token = api.track("malformed-profile-bearer"); status = 401; code = "AUTHENTICATION_REQUIRED"; }
        else if (actor.equals("REVOKED")) {
            var session = api.signIn(user); token = session.accessToken();
            assertThat(api.logout(session.refreshToken()).statusCode()).isEqualTo(204);
            status = 401; code = "AUTHENTICATION_REQUIRED";
        } else if (actor.startsWith("ADMIN_") || actor.startsWith("MODERATOR_")) {
            api.grantRole(user, actor.startsWith("ADMIN_") ? "ADMIN" : "MODERATOR");
            String state = actor.substring(actor.indexOf('_') + 1);
            if (state.equals("ENROLLMENT_REQUIRED")) token = api.session(api.login(user.username(),user.password()),state).accessToken();
            else {
                var enrolled = api.enroll(user);
                if (state.equals("VERIFIED")) token = enrolled.session().accessToken();
                else {
                    var challenge = api.session(api.login(user.username(),user.password()),"VERIFICATION_REQUIRED");
                    token = state.equals("REPLACEMENT_REQUIRED")
                            ? api.session(api.useBackupCode(challenge.accessToken(),enrolled.backupCodes().getFirst()),state).accessToken()
                            : challenge.accessToken();
                }
            }
            if (!state.equals("VERIFIED")) code = "MFA_REQUIRED";
        } else {
            if (actor.equals("DELIVERY_PERSON")) api.grantRole(user, "DELIVERY_PERSON");
            token = api.signIn(user).accessToken();
        }
        var headers = new HashMap<String,String>(); headers.put("Content-Type","application/json");
        if (token != null) headers.put("Authorization","Bearer " + token);
        UUID guessed = UUID.randomUUID();
        Map<String,Object> previous = null;
        for (UUID id : List.of(real, guessed)) {
            var response = api.send("GET", "/api/admin/users/" + id + "/profile", headers, null);
            check(response,status,code); var body = new HashMap<>(json(response)); body.remove("requestId");
            if(previous != null) assertThat(body).isEqualTo(previous); previous = body;
        }
        previous = null;
        for (UUID id : List.of(real,guessed)) {
            // Invalid/unknown fields also remain hidden behind authorization.
            var response = api.send("POST","/api/admin/users/profile-search",headers,"{\"userId\":\"" + id + "\"}");
            check(response,status,code); var body = new HashMap<>(json(response)); body.remove("requestId");
            if(previous != null) assertThat(body).isEqualTo(previous); previous = body;
        }
    }

    @Test void aVerifiedAdminWithClosureRequestedKeepsBothRoutes() throws Exception {
        var admin = api.verifiedAdmin(); api.accountState(admin.user(), "CLOSURE_REQUESTED");
        var detail = api.adminProfile(admin.token(), api.userId(admin.user()));
        assertThat(detail.statusCode()).isEqualTo(200);
        assertThat(json(detail)).containsEntry("accountState", "CLOSURE_REQUESTED");
        var search = api.profileSearch(admin.token(), Map.of("username",admin.user().username()));
        assertThat(search.statusCode()).isEqualTo(200);
        for (var response : List.of(detail,search)) assertThat(api.database().single(
                "SELECT count(*) FROM admin_profile_access_events WHERE request_id=?",Long.class,
                response.headers().firstValue("X-Request-ID").orElseThrow())).isOne();
    }
    private void check(HttpResponse<String> response,int status,String code) throws Exception {
        assertError(response,status,code); assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE request_id=?",Long.class,
                response.headers().firstValue("X-Request-ID").orElseThrow())).isZero();
    }
}
