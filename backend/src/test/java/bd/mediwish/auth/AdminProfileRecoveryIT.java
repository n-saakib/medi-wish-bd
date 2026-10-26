package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.*;

import java.net.http.HttpResponse;
import java.util.*;
import java.util.concurrent.*;

import static bd.mediwish.testsupport.ApiAssertions.*;
import static bd.mediwish.auth.AdminProfileIT.DETAIL;
import static org.assertj.core.api.Assertions.*;

/** Concurrent read auditing, version-consistent owner edits and durable reads after restart. */
@Tag("integration") @Tag("recovery") @Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS) @ExtendWith(OutputCaptureExtension.class)
class AdminProfileRecoveryIT {
    private final AuthApi api = AuthApi.start();
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test void twoAdminsReadTheSameProfileConcurrentlyAndBothAccessesAreAudited() throws Exception {
        var first = api.verifiedAdmin(); var second = api.verifiedAdmin(); UUID id = api.userId(api.registered());
        var responses = AuthApi.race(() -> api.adminProfile(first.token(), id), () -> api.adminProfile(second.token(), id));
        for (var response : responses) {
            assertThat(response.statusCode()).isEqualTo(200); assertThat(json(response)).containsOnlyKeys(DETAIL);
        }
        assertThat(json(responses.get(0))).isEqualTo(json(responses.get(1)));
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE subject_user_id=? "
                + "AND request_id IN (?,?)", Long.class, id, requestId(responses.get(0)), requestId(responses.get(1)))).isEqualTo(2);
    }

    @Test void readsDuringOwnerEditsKeepFullNameAndProfileVersionTogether() throws Exception {
        var admin = api.verifiedAdmin(); var owner = api.registered(); UUID id = api.userId(owner);
        String token = api.signIn(owner).accessToken();
        for (int version = 1; version <= 12; version++) api.track("Synthetic v" + version);
        assertVersion(api.adminProfile(admin.token(), id));
        var ready = new CountDownLatch(2); var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var edits = executor.submit(() -> {
                ready.countDown(); start.await();
                for (int version = 0; version < 12; version++)
                    assertThat(api.putProfile(token, api.profileEdit(owner, version, "Synthetic v" + (version + 1), null))
                            .statusCode()).isEqualTo(200);
                return true;
            });
            var reads = executor.submit(() -> {
                ready.countDown(); start.await();
                for (int read = 0; read < 24; read++) assertVersion(api.adminProfile(admin.token(), id));
                return true;
            });
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue(); start.countDown();
            assertThat(edits.get(30, TimeUnit.SECONDS)).isTrue(); assertThat(reads.get(30, TimeUnit.SECONDS)).isTrue();
        } finally { start.countDown(); }
        var after = api.adminProfile(admin.token(), id); assertVersion(after);
        assertThat(((Number) json(after).get("profileVersion")).longValue()).isEqualTo(12);
    }

    @Test void profileAndPriorAuditRowsSurviveApplicationRestartOnTheSameSchema() throws Exception {
        var admin = api.verifiedAdmin(); UUID id = api.userId(api.registered());
        var before = api.adminProfile(admin.token(), id); assertThat(before.statusCode()).isEqualTo(200);
        String priorRequest = requestId(before);
        api.app().restart();
        var after = api.adminProfile(admin.token(), id); assertThat(after.statusCode()).isEqualTo(200);
        assertThat(json(after)).containsOnlyKeys(DETAIL).isEqualTo(json(before));
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE subject_user_id=? "
                + "AND request_id IN (?,?)", Long.class, id, priorRequest, requestId(after))).isEqualTo(2);
    }

    private void assertVersion(HttpResponse<String> response) throws Exception {
        assertThat(response.statusCode()).isEqualTo(200);
        var body = json(response); assertThat(body).containsOnlyKeys(DETAIL);
        long version = ((Number) body.get("profileVersion")).longValue();
        assertThat(Objects.equals(body.get("fullName"), version == 0 ? null : "Synthetic v" + version))
                .as("the full name belongs to the returned profile version").isTrue();
    }
    private String requestId(HttpResponse<String> response) { return response.headers().firstValue("X-Request-ID").orElseThrow(); }
}