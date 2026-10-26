package bd.mediwish.auth;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.auth.AdminProfileIT.addresses;
import static bd.mediwish.auth.AdminProfileIT.items;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** Request-wide statement bounds, independent of full page size and saved-address count. */
@Tag("integration")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AdminProfilePerformanceIT {
    private final AuthApi api = AuthApi.start();

    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test
    void fullPagesAndAddressBooksHaveConstantBoundedStatementCounts() throws Exception {
        var admin = api.verifiedAdmin();
        var owner = api.registered();
        String ownerToken = api.signIn(owner).accessToken();
        UUID ownerId = api.userId(owner);
        String prefix = api.track("perf" + UUID.randomUUID().toString().substring(0, 8));
        String mobilePrefix = "016" + String.format(Locale.ROOT, "%05d", ThreadLocalRandom.current().nextInt(100_000));
        String verifier = api.track("synthetic-performance-verifier-" + UUID.randomUUID());
        assertThat(api.database().update("""
                WITH seeded AS (
                  INSERT INTO users(id,username,mobile,email,password_hash,mobile_verified,created_at)
                  SELECT gen_random_uuid(), ? || lpad(n::text,3,'0'), ? || lpad(n::text,3,'0'),
                         ? || n::text || '@example.test', ?, false, now()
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
        long mobileCount, emailCount, emptyBook, threeAddresses;
        try {
            statistics.setStatisticsEnabled(true);
            var sizes = List.of(1, 20, 50);
            for (int index = 0; index < sizes.size(); index++) {
                int size = sizes.get(index);
                statistics.clear();
                var response = api.profileSearch(admin.token(), Map.of("username", prefix, "size", size));
                fullPages[index] = statistics.getPrepareStatementCount();
                assertThat(response.statusCode()).isEqualTo(200);
                assertThat(items(json(response))).hasSize(size);
                assertThat(((Number) json(response).get("totalItems")).longValue()).isEqualTo(60);
                assertThat(fullPages[index]).as("full-page request statement count").isPositive().isLessThanOrEqualTo(12);
            }
            assertThat(fullPages[1]).as("size 20 uses the same statements as size 1").isEqualTo(fullPages[0]);
            assertThat(fullPages[2]).as("size 50 uses the same statements as size 1").isEqualTo(fullPages[0]);

            statistics.clear();
            var mobileResponse = api.profileSearch(admin.token(), Map.of("mobile", mobile));
            mobileCount = statistics.getPrepareStatementCount();
            assertThat(mobileResponse.statusCode()).isEqualTo(200);
            assertThat(items(json(mobileResponse))).hasSize(1);
            assertThat(mobileCount).as("exact mobile request statement count").isPositive().isLessThanOrEqualTo(12);

            statistics.clear();
            var emailResponse = api.profileSearch(admin.token(), Map.of("email", email));
            emailCount = statistics.getPrepareStatementCount();
            assertThat(emailResponse.statusCode()).isEqualTo(200);
            assertThat(items(json(emailResponse))).hasSize(1);
            assertThat(emailCount).as("exact email request statement count").isPositive().isLessThanOrEqualTo(12);

            statistics.clear();
            var emptyResponse = api.adminProfile(admin.token(), ownerId);
            emptyBook = statistics.getPrepareStatementCount();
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
            var threeResponse = api.adminProfile(admin.token(), ownerId);
            threeAddresses = statistics.getPrepareStatementCount();
            assertThat(threeResponse.statusCode()).isEqualTo(200);
            assertThat(addresses(json(threeResponse))).hasSize(3);
            assertThat(threeAddresses).as("three-address request statement count").isPositive().isLessThanOrEqualTo(12)
                    .isEqualTo(emptyBook);
        } finally {
            statistics.setStatisticsEnabled(originallyEnabled);
        }
        System.out.printf("T13 statements: fullPage1=%d, fullPage20=%d, fullPage50=%d, mobile=%d, email=%d, detail0=%d, detail3=%d%n",
                fullPages[0], fullPages[1], fullPages[2], mobileCount, emailCount, emptyBook, threeAddresses);
    }
}
