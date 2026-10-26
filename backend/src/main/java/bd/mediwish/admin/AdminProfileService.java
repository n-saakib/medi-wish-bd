package bd.mediwish.admin;

import bd.mediwish.address.SavedAddressRepository;
import bd.mediwish.auth.UserNotFoundException;
import org.slf4j.MDC;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;

/** Audited profile reads; authorization is enforced by the HTTP security boundary. */
@Service
public class AdminProfileService {
    private final AdminProfileReadRepository reads;
    private final SavedAddressRepository addresses;
    private final AdminProfileAccessRepository audit;
    private final Clock clock;

    AdminProfileService(AdminProfileReadRepository reads, SavedAddressRepository addresses,
                        AdminProfileAccessRepository audit, Clock clock) {
        this.reads = reads; this.addresses = addresses; this.audit = audit; this.clock = clock;
    }

    @Transactional
    public ProfileDetail detail(UUID actorId, UUID userId) {
        var row = reads.profile(userId, AdminProfileRules.VISIBLE_STATES).orElseThrow(UserNotFoundException::new);
        var result = AdminProfileRules.detail(row, addresses.findByUserIdOrderByCreatedAtAscIdAsc(userId));
        audit.save(AdminProfileAccess.view(actorId, userId, clock.instant(), MDC.get("requestId")));
        return result;
    }

    @Transactional
    public ProfilePage search(UUID actorId, ProfileFilter filter, int page, int size) {
        String prefix = null, mobile = null, email = null;
        if (filter != null) {
            switch (filter.kind()) {
                case USERNAME -> prefix = AdminProfileRules.usernamePattern(filter.value());
                case MOBILE -> mobile = filter.value();
                case EMAIL -> email = filter.value();
            }
        }
        boolean overflow = AdminProfileRules.overflows(page, size);
        var ids = reads.searchIds(AdminProfileRules.VISIBLE_STATES.stream().map(Enum::name).toList(),
                prefix, mobile, email, overflow ? PageRequest.of(0, 1) : PageRequest.of(page, size));
        List<ProfileSummary> items = List.of();
        if (!overflow && !ids.isEmpty()) {
            var rows = reads.summaries(ids.getContent(), AdminProfileRules.VISIBLE_STATES).stream()
                    .collect(Collectors.toMap(ProfileSummary::id, row -> row));
            items = ids.getContent().stream().map(rows::get).filter(Objects::nonNull).toList();
        }
        audit.save(AdminProfileAccess.search(actorId, filter == null ? null : filter.kind(),
                items.size(), clock.instant(), MDC.get("requestId")));
        return new ProfilePage(items, page, size, ids.getTotalElements());
    }
}
