package bd.mediwish.admin;

import bd.mediwish.address.SavedAddressRepository;
import bd.mediwish.auth.UserNotFoundException;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.MDC;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class AdminProfileServiceTest {
    private static final Instant NOW = Instant.parse("2026-10-25T00:00:00Z");
    private final UUID actor = UUID.randomUUID(), target = UUID.randomUUID();
    @Mock AdminProfileReadRepository reads;
    @Mock SavedAddressRepository addresses;
    @Mock AdminProfileAccessRepository audit;
    private AdminProfileService service;

    @BeforeEach void setUp() { service = new AdminProfileService(reads, addresses, audit, Clock.fixed(NOW, ZoneOffset.UTC)); }
    @AfterEach void clearRequestId() { MDC.remove("requestId"); }

    @Test
    void detailReturnsItsProjectionAndWritesOneViewWithTheActorAndRequestId() {
        when(reads.profile(target, AdminProfileRules.VISIBLE_STATES)).thenReturn(Optional.of(row()));
        when(addresses.findByUserIdOrderByCreatedAtAscIdAsc(target)).thenReturn(List.of());
        MDC.put("requestId", "t13-unit-request");
        var result = service.detail(actor, target);
        assertThat(result.id()).isEqualTo(target);
        assertThat(result.addresses()).isEmpty();
        var event = ArgumentCaptor.forClass(AdminProfileAccess.class);
        verify(audit).save(event.capture());
        assertThat(event.getValue().kind()).isEqualTo(AdminProfileAccess.Kind.PROFILE_VIEW);
        assertThat(event.getValue().actorUserId()).isEqualTo(actor);
        assertThat(event.getValue().subjectUserId()).isEqualTo(target);
        assertThat(event.getValue().requestId()).isEqualTo("t13-unit-request");
        assertThat(event.getValue().dataGroups()).isEqualTo("PROFILE,ADDRESSES");
        assertThat(event.getValue().filterKind()).isNull();
        assertThat(event.getValue().resultCount()).isNull();
        verifyNoMoreInteractions(audit);
    }

    @Test
    void absentProfilesThrowWithoutLoadingAddressesOrWritingAudit() {
        when(reads.profile(target, AdminProfileRules.VISIBLE_STATES)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.detail(actor, target)).isInstanceOf(UserNotFoundException.class);
        verifyNoInteractions(addresses, audit);
    }

    @ParameterizedTest
    @ValueSource(strings = {"detail", "search"})
    void anAuditFailureIsNeverSwallowed(String read) {
        var failure = new IllegalStateException("synthetic failure");
        when(audit.save(any())).thenThrow(failure);
        if (read.equals("detail")) {
            when(reads.profile(target, AdminProfileRules.VISIBLE_STATES)).thenReturn(Optional.of(row()));
            when(addresses.findByUserIdOrderByCreatedAtAscIdAsc(target)).thenReturn(List.of());
            assertThatThrownBy(() -> service.detail(actor, target)).isSameAs(failure);
        } else {
            when(reads.searchIds(any(), any(), any(), any(), any())).thenReturn(new PageImpl<>(List.of()));
            assertThatThrownBy(() -> service.search(actor, null, 0, 20)).isSameAs(failure);
        }
    }

    @Test
    void aSearchRestoresIdOrderDropsMissingRowsAndAuditsTheActualCount() {
        UUID first = UUID.randomUUID(), missing = UUID.randomUUID(), last = UUID.randomUUID();
        var one = summary(first); var three = summary(last);
        var paging = PageRequest.of(1, 3);
        when(reads.searchIds(List.of("ACTIVE", "CLOSURE_REQUESTED"), "literal\\_%", null, null, paging))
                .thenReturn(new PageImpl<>(List.of(first, missing, last), paging, 12));
        when(reads.summaries(List.of(first, missing, last), AdminProfileRules.VISIBLE_STATES)).thenReturn(List.of(three, one));
        MDC.put("requestId", "t13-unit-request");
        var page = service.search(actor, new ProfileFilter(AdminProfileAccess.FilterKind.USERNAME, "literal_"), 1, 3);
        assertThat(page.items()).containsExactly(one, three);
        assertThat(page.page()).isEqualTo(1);
        assertThat(page.size()).isEqualTo(3);
        assertThat(page.totalItems()).isEqualTo(12);
        var event = ArgumentCaptor.forClass(AdminProfileAccess.class);
        verify(audit).save(event.capture());
        assertThat(event.getValue().kind()).isEqualTo(AdminProfileAccess.Kind.PROFILE_SEARCH);
        assertThat(event.getValue().filterKind()).isEqualTo(AdminProfileAccess.FilterKind.USERNAME);
        assertThat(event.getValue().resultCount()).isEqualTo(2);
        assertThat(event.getValue().actorUserId()).isEqualTo(actor);
        assertThat(event.getValue().subjectUserId()).isNull();
        assertThat(event.getValue().requestId()).isEqualTo("t13-unit-request");
        assertThat(event.getValue().dataGroups()).isEqualTo("SUMMARY");
        verifyNoInteractions(addresses);
        verifyNoMoreInteractions(audit);
    }

    @Test
    void emptySearchesSkipTheSummaryQueryAndStillAuditZeroResults() {
        when(reads.searchIds(List.of("ACTIVE", "CLOSURE_REQUESTED"), null, null, null, PageRequest.of(0, 20)))
                .thenReturn(new PageImpl<>(List.of()));
        var page = service.search(actor, null, 0, 20);
        assertThat(page.items()).isEmpty();
        assertThat(page.totalItems()).isZero();
        verify(reads, never()).summaries(any(), any());
        var event = ArgumentCaptor.forClass(AdminProfileAccess.class);
        verify(audit).save(event.capture());
        assertThat(event.getValue().filterKind()).isNull();
        assertThat(event.getValue().resultCount()).isZero();
        assertThat(event.getValue().requestId()).isNull();
    }

    @Test
    void exactContactFiltersNeverBecomePrefixFilters() {
        for (var kind : List.of(AdminProfileAccess.FilterKind.MOBILE, AdminProfileAccess.FilterKind.EMAIL)) {
            String value = kind == AdminProfileAccess.FilterKind.MOBILE ? "01712345678" : "synthetic@example.test";
            String mobile = kind == AdminProfileAccess.FilterKind.MOBILE ? value : null;
            String email = kind == AdminProfileAccess.FilterKind.EMAIL ? value : null;
            when(reads.searchIds(List.of("ACTIVE", "CLOSURE_REQUESTED"), null, mobile, email, PageRequest.of(0, 20)))
                    .thenReturn(new PageImpl<>(List.of()));
            assertThat(service.search(actor, new ProfileFilter(kind, value), 0, 20).items()).isEmpty();
            verify(reads).searchIds(List.of("ACTIVE", "CLOSURE_REQUESTED"), null, mobile, email, PageRequest.of(0, 20));
        }
    }

    @Test
    void anOffsetOverflowUsesOneSmallPageForTheRealTotalAndAuditsZero() {
        var paging = PageRequest.of(0, 1);
        when(reads.searchIds(List.of("ACTIVE", "CLOSURE_REQUESTED"), null, null, null, paging))
                .thenReturn(new PageImpl<>(List.of(target), paging, 17));
        var page = service.search(actor, null, Integer.MAX_VALUE, 50);
        assertThat(page.items()).isEmpty();
        assertThat(page.totalItems()).isEqualTo(17);
        assertThat(page.page()).isEqualTo(Integer.MAX_VALUE);
        assertThat(page.size()).isEqualTo(50);
        verify(reads).searchIds(List.of("ACTIVE", "CLOSURE_REQUESTED"), null, null, null, paging);
        verifyNoMoreInteractions(reads);
        var event = ArgumentCaptor.forClass(AdminProfileAccess.class);
        verify(audit).save(event.capture());
        assertThat(event.getValue().resultCount()).isZero();
    }

    private ProfileSummary summary(UUID id) {
        return new ProfileSummary(id, "synthetic.user", null, UserRole.CUSTOMER, AccountState.ACTIVE, NOW);
    }

    private ProfileRow row() {
        return new ProfileRow(target, "synthetic.user", UserRole.CUSTOMER, NOW, null,
                "01712345678", null, null, AccountState.ACTIVE, 0);
    }
}
