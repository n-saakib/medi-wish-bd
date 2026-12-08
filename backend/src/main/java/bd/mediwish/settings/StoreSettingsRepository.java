package bd.mediwish.settings;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.UUID;

/**
 * Ticket 32 native SQL over the single {@code store_settings} row (id 1, seeded by changeset 032), in the caller's
 * transaction.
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
}
