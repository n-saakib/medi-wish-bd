package bd.mediwish.auth;

import bd.mediwish.admin.AdminProfileReadRepository;
import bd.mediwish.admin.AdminProfileRules;
import bd.mediwish.admin.AdminProfileService;
import bd.mediwish.admin.ProfileAddress;
import bd.mediwish.admin.ProfileSummary;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.data.domain.PageRequest;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** T2 scalar-query and audited-service proof over migrated PostgreSQL and real owner fixtures. */
@Tag("integration")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AdminProfileReadIT {
    private final AuthApi api = AuthApi.start();
    private final AdminProfileService service = api.app().bean(AdminProfileService.class);
    private final AdminProfileReadRepository reads = api.app().bean(AdminProfileReadRepository.class);

    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test
    void profileAndAddressProjectionsUseOwnerDataAndCommitOneAuditRow() throws Exception {
        UUID actor = api.userId(api.registered());
        var owner = api.registered();
        String token = api.signIn(owner).accessToken();
        String name = api.track("Synthetic-" + UUID.randomUUID());
        assertThat(api.putProfile(token, api.profileEdit(owner, 0, name, "1985-01-02")).statusCode()).isEqualTo(200);
        String pending = api.newUser().mobile();
        assertThat(api.stageMobile(token, pending).statusCode()).isEqualTo(202);
        var ids = new ArrayList<UUID>();
        var fields = new ArrayList<AuthApi.Address>();
        for (int index = 0; index < 3; index++) {
            UUID id = UUID.randomUUID(); ids.add(id);
            var address = api.newAddress(); fields.add(address);
            assertThat(api.postAddress(token, AuthApi.addressBody(id, address, index == 1)).statusCode()).isEqualTo(201);
        }
        UUID subject = api.userId(owner);
        var detail = service.detail(actor, subject);
        assertThat(detail.id()).isEqualTo(subject);
        assertThat(detail.username()).isEqualTo(owner.username());
        assertThat(detail.role()).isEqualTo(UserRole.CUSTOMER);
        assertThat(detail.fullName()).isEqualTo(name);
        assertThat(detail.mobile()).isEqualTo(owner.mobile());
        assertThat(detail.mobileVerified()).isFalse();
        assertThat(detail.pendingMobile()).isEqualTo(pending);
        assertThat(detail.email()).isEqualTo(owner.email());
        assertThat(detail.dateOfBirth()).hasToString("1985-01-02");
        assertThat(detail.accountState()).isEqualTo(AccountState.ACTIVE);
        assertThat(detail.profileVersion()).isEqualTo(1);
        assertThat(detail.createdAt()).isNotNull();
        assertThat(detail.addresses()).extracting(ProfileAddress::id).containsExactlyElementsOf(ids);
        assertThat(detail.addresses()).extracting(ProfileAddress::isDefault).containsExactly(false, true, false);
        for (int index = 0; index < 3; index++) {
            var expected = fields.get(index); var actual = detail.addresses().get(index);
            assertThat(actual).isEqualTo(new ProfileAddress(ids.get(index), expected.label(), expected.recipientName(),
                    expected.mobile(), expected.addressLine(), expected.city(), index == 1));
        }
        assertThat(auditCount(actor)).isEqualTo(1);
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE actor_user_id = ? "
                + "AND subject_user_id = ? AND kind = 'PROFILE_VIEW' AND data_groups = 'PROFILE,ADDRESSES' "
                + "AND request_id IS NULL", Long.class, actor, subject)).isEqualTo(1);
    }

    @Test
    void notFoundWritesNoAuditRow() throws Exception {
        UUID actor = api.userId(api.registered());
        assertThatThrownBy(() -> service.detail(actor, UUID.randomUUID())).isInstanceOf(UserNotFoundException.class);
        assertThat(auditCount(actor)).isZero();
    }

    @Test
    void eachRepositoryQueryEnforcesItsExplicitStateAllowList() throws Exception {
        UUID actor = api.userId(api.registered());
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
        assertThat(service.detail(actor, id).accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(auditCount(actor)).isEqualTo(1);
    }

    @Test
    void searchReturnsUuidPagesInByteOrderWithTheirTotalAndAuditRows() throws Exception {
        UUID actor = api.userId(api.registered());
        String prefix = api.track("read" + UUID.randomUUID().toString().substring(0, 8));
        for (String suffix : List.of("_a", ".a", "0a")) {
            var base = api.newUser();
            api.register(new AuthApi.User(api.track(prefix + suffix), base.mobile(), base.email(), base.password()));
        }
        var ids = reads.searchIds(List.of("ACTIVE", "CLOSURE_REQUESTED"), prefix + "%", null, null, PageRequest.of(0, 2));
        assertThat(ids.getContent()).hasSize(2).allSatisfy(id -> assertThat(id).isInstanceOf(UUID.class));
        assertThat(ids.getTotalElements()).isEqualTo(3);
        var summaryRows = reads.summaries(ids.getContent(), AdminProfileRules.VISIBLE_STATES);
        assertThat(summaryRows).hasSize(2).allSatisfy(row -> {
            assertThat(row.role()).isEqualTo(UserRole.CUSTOMER);
            assertThat(row.accountState()).isEqualTo(AccountState.ACTIVE);
        });
        var request = new bd.mediwish.admin.ProfileFilter(bd.mediwish.admin.AdminProfileAccess.FilterKind.USERNAME, prefix);
        var first = service.search(actor, request, 0, 2);
        var second = service.search(actor, request, 1, 2);
        assertThat(first.items()).extracting(ProfileSummary::username).containsExactly(prefix + ".a", prefix + "0a");
        assertThat(second.items()).extracting(ProfileSummary::username).containsExactly(prefix + "_a");
        assertThat(first.totalItems()).isEqualTo(3);
        assertThat(second.totalItems()).isEqualTo(3);
        assertThat(auditCount(actor)).isEqualTo(2);
    }

    private long auditCount(UUID actor) throws Exception {
        return api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE actor_user_id = ?", Long.class, actor);
    }
}
