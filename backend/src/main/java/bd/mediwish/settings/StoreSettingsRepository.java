package bd.mediwish.settings;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * Ticket 32 native SQL over the single {@code store_settings} row (id 1, seeded by changeset 032), in the caller's
 * transaction. Ticket 38 adds the cancellation cutoff column of the same row, read plain, {@code FOR SHARE} (by a cancel
 * under its Order lock) or {@code FOR UPDATE} (by a change), and its audit table {@code cancellation_cutoff_changes}
 * with the actor's username ({@code null} once the Admin is deleted). The cutoff statements never touch the Ticket 32
 * columns.
 */
@Repository
class StoreSettingsRepository {
    private static final String READ = "SELECT guest_password_email_enabled FROM store_settings WHERE id = 1";
    private static final String LOCK = READ + " FOR UPDATE";
    private static final String UPDATE = """
            UPDATE store_settings SET guest_password_email_enabled = :enabled, updated_at = :updatedAt,
                updated_by = :updatedBy
            WHERE id = 1
            """;
    private static final String CUTOFF = "SELECT cancellation_cutoff FROM store_settings WHERE id = 1";
    private static final String CUTOFF_FOR_SHARE = CUTOFF + " FOR SHARE";
    private static final String CUTOFF_FOR_UPDATE = CUTOFF + " FOR UPDATE";
    private static final String UPDATE_CUTOFF = "UPDATE store_settings SET cancellation_cutoff = :cutoff WHERE id = 1";
    private static final String INSERT_CUTOFF_CHANGE = """
            INSERT INTO cancellation_cutoff_changes (id, old_cutoff, new_cutoff, actor_user_id, occurred_at, request_id)
            VALUES (:id, :oldCutoff, :newCutoff, :actor, :occurredAt, CAST(:requestId AS varchar))
            """;
    /** Newest first through {@code ix_cancellation_cutoff_changes_occurred}. */
    private static final String CUTOFF_CHANGES = """
            SELECT c.occurred_at, c.old_cutoff, c.new_cutoff, u.username FROM cancellation_cutoff_changes c
            LEFT JOIN users u ON u.id = c.actor_user_id
            ORDER BY c.occurred_at DESC, c.id DESC LIMIT :limit
            """;

    private final EntityManager entities;

    StoreSettingsRepository(EntityManager entities) {
        this.entities = entities;
    }

    boolean guestPasswordEmailEnabled() {
        return (Boolean) entities.createNativeQuery(READ).getSingleResult();
    }

    /** The current value under the row lock, held until the transaction ends. */
    boolean lockGuestPasswordEmailEnabled() {
        return (Boolean) entities.createNativeQuery(LOCK).getSingleResult();
    }

    void setGuestPasswordEmail(boolean enabled, Instant updatedAt, UUID updatedBy) {
        int rows = entities.createNativeQuery(UPDATE)
                .setParameter("enabled", enabled)
                .setParameter("updatedAt", updatedAt)
                .setParameter("updatedBy", updatedBy)
                .executeUpdate();
        if (rows != 1) throw new IllegalStateException("Store settings row is missing");
    }

    /** Ticket 38: the current cutoff, a plain read. */
    Cutoff cutoff() {
        return Cutoff.valueOf((String) entities.createNativeQuery(CUTOFF).getSingleResult());
    }

    /** Ticket 38 D6: the cutoff with the row shared until the transaction ends, so a change waits for the cancel. */
    Cutoff cutoffForShare() {
        return Cutoff.valueOf((String) entities.createNativeQuery(CUTOFF_FOR_SHARE).getSingleResult());
    }

    /** Ticket 38 D7: the cutoff under the row lock, held until the transaction ends. */
    Cutoff lockCutoff() {
        return Cutoff.valueOf((String) entities.createNativeQuery(CUTOFF_FOR_UPDATE).getSingleResult());
    }

    void setCutoff(Cutoff cutoff) {
        int rows = entities.createNativeQuery(UPDATE_CUTOFF).setParameter("cutoff", cutoff.name()).executeUpdate();
        if (rows != 1) throw new IllegalStateException("Store settings row is missing");
    }

    /** One audit row of a cutoff change; {@code requestId} correlates it with the request. */
    void insertCutoffChange(UUID id, Cutoff oldCutoff, Cutoff newCutoff, UUID actor, Instant occurredAt,
                            String requestId) {
        entities.createNativeQuery(INSERT_CUTOFF_CHANGE)
                .setParameter("id", id)
                .setParameter("oldCutoff", oldCutoff.name())
                .setParameter("newCutoff", newCutoff.name())
                .setParameter("actor", actor)
                .setParameter("occurredAt", occurredAt)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    /** The newest {@code limit} cutoff changes, newest first. */
    List<StoreSettingsService.CutoffChange> cutoffChanges(int limit) {
        List<?> rows = entities.createNativeQuery(CUTOFF_CHANGES).setParameter("limit", limit).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> new StoreSettingsService.CutoffChange(
                instant(row[0]).toString(), Cutoff.valueOf((String) row[1]), Cutoff.valueOf((String) row[2]),
                (String) row[3])).toList();
    }

    private static Instant instant(Object value) {
        return switch (value) {
            case Instant instant -> instant;
            case OffsetDateTime offset -> offset.toInstant();
            case Timestamp timestamp -> timestamp.toInstant();
            default -> throw new IllegalStateException("Unexpected timestamp type");
        };
    }
}
