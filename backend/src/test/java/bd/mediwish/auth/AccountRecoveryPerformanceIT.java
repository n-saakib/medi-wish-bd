package bd.mediwish.auth;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.UUID;

import static bd.mediwish.auth.AccountRecoveryIT.checks;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 07 request-wide statement counts: the recovery card read stays constant with a full 20-row history. */
@Tag("integration")
@Tag("sanity")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AccountRecoveryPerformanceIT {
    private final AuthApi api = AuthApi.start();

    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test
    void theOverviewHasAConstantBoundedStatementCountAndCommandsAreObserved() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        var statistics = api.app().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        boolean originallyEnabled = statistics.isStatisticsEnabled();
        long oneRow, fullHistory, verifiedCheck, unverifiedCheck, completion;
        try {
            statistics.setStatisticsEnabled(true);
            oneRow = overviewStatements(statistics, admin, id, 1);

            assertThat(api.database().update("""
                    INSERT INTO account_recovery_checks(id, command_id, occurred_at, actor_user_id, target_user_id, method, outcome)
                    SELECT gen_random_uuid(), gen_random_uuid(), now() - n * interval '1 minute', ?, ?, 'IN_PERSON', 'NOT_VERIFIED'
                    FROM generate_series(1, 30) AS series(n)
                    """, api.userId(admin.user()), id)).isEqualTo(30);
            fullHistory = overviewStatements(statistics, admin, id, 20);
            assertThat(fullHistory).as("20 history rows use the statements of one").isEqualTo(oneRow);

            statistics.clear();
            var verified = api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                    admin.user().password());
            verifiedCheck = statistics.getPrepareStatementCount();
            assertThat(verified.statusCode()).isEqualTo(200);
            String latest = api.track((String) json(verified).get("recoveryCode"));
            assertThat(latest).isNotEqualTo(code);

            statistics.clear();
            assertThat(api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "IN_PERSON", "NOT_VERIFIED",
                    admin.user().password()).statusCode()).isEqualTo(200);
            unverifiedCheck = statistics.getPrepareStatementCount();

            statistics.clear();
            assertThat(api.completeAccountRecovery(customer.username(), latest, api.newPassword()).statusCode())
                    .isEqualTo(204);
            completion = statistics.getPrepareStatementCount();
            for (long count : new long[] {verifiedCheck, unverifiedCheck, completion}) {
                assertThat(count).as("command statement count").isPositive().isLessThanOrEqualTo(20);
            }
        } finally {
            statistics.setStatisticsEnabled(originallyEnabled);
        }
        System.out.printf("T07 statements: overview1=%d, overview20=%d, verifiedCheck=%d, unverifiedCheck=%d, completion=%d%n",
                oneRow, fullHistory, verifiedCheck, unverifiedCheck, completion);
    }

    private long overviewStatements(Statistics statistics, AuthApi.StaffSession admin, UUID id, int rows) throws Exception {
        statistics.clear();
        var response = api.recoveryOverview(admin.token(), id);
        long count = statistics.getPrepareStatementCount();
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(checks(json(response))).hasSize(rows);
        assertThat(json(response).get("pendingCodeExpiresAt")).isNotNull();
        assertThat(count).as("overview statement count").isPositive().isLessThanOrEqualTo(8);
        return count;
    }
}
