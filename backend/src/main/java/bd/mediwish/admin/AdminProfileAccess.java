package bd.mediwish.admin;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/** Append-only access metadata; no personal values or filter text are retained. */
@Entity
@Table(name = "admin_profile_access_events")
public class AdminProfileAccess {
    public enum Kind { PROFILE_VIEW, PROFILE_SEARCH }
    public enum FilterKind { USERNAME, MOBILE, EMAIL }

    @Id @Column(updatable = false) private UUID id;
    @Column(name = "occurred_at", nullable = false, updatable = false) private Instant occurredAt;
    @Column(name = "actor_user_id", updatable = false) private UUID actorUserId;
    @Column(name = "subject_user_id", updatable = false) private UUID subjectUserId;
    @Enumerated(EnumType.STRING) @Column(nullable = false, length = 16, updatable = false) private Kind kind;
    @Column(name = "data_groups", nullable = false, length = 32, updatable = false) private String dataGroups;
    @Enumerated(EnumType.STRING) @Column(name = "filter_kind", length = 16, updatable = false) private FilterKind filterKind;
    @Column(name = "result_count", updatable = false) private Integer resultCount;
    @Column(name = "request_id", length = 64, updatable = false) private String requestId;

    protected AdminProfileAccess() {}

    private AdminProfileAccess(UUID actor, UUID subject, Kind kind, String groups, FilterKind filter,
                               Integer count, Instant at, String requestId) {
        id = UUID.randomUUID();
        actorUserId = actor; subjectUserId = subject; this.kind = kind; dataGroups = groups;
        filterKind = filter; resultCount = count; occurredAt = at; this.requestId = requestId;
    }

    public static AdminProfileAccess view(UUID actor, UUID subject, Instant at, String requestId) {
        return new AdminProfileAccess(actor, subject, Kind.PROFILE_VIEW, "PROFILE,ADDRESSES", null, null, at, requestId);
    }

    public static AdminProfileAccess search(UUID actor, FilterKind filter, int count, Instant at, String requestId) {
        return new AdminProfileAccess(actor, null, Kind.PROFILE_SEARCH, "SUMMARY", filter, count, at, requestId);
    }

    public Kind kind() { return kind; }
    public UUID subjectUserId() { return subjectUserId; }
    public UUID actorUserId() { return actorUserId; }
    public FilterKind filterKind() { return filterKind; }
    public Integer resultCount() { return resultCount; }
    public String dataGroups() { return dataGroups; }
    public String requestId() { return requestId; }
}
