package bd.mediwish.settings;

import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/**
 * Ticket 32 Admin store settings (plan D1, D2): today only the guest-password email option, default off. A read joins
 * the caller's transaction when there is one (checkout and the send re-check it there). A change locks the row and
 * writes the value, the time and the Admin only when the value differs; the same value is a no-op. Last write wins.
 */
@Service
public class StoreSettingsService {
    private final StoreSettingsRepository repository;
    private final Clock clock;
    private final TransactionTemplate read;
    private final TransactionTemplate write;

    StoreSettingsService(StoreSettingsRepository repository, PlatformTransactionManager transactions, Clock clock) {
        this.repository = repository;
        this.clock = clock;
        this.read = new TransactionTemplate(transactions);
        this.read.setReadOnly(true);
        this.write = new TransactionTemplate(transactions);
        this.write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    /** Whether a guest may ask for the newly displayed password by email. */
    public boolean guestPasswordEmailEnabled() {
        return Boolean.TRUE.equals(read.execute(status -> repository.guestPasswordEmailEnabled()));
    }

    /** Sets the option for {@code actor}; answers the value now stored. */
    boolean setGuestPasswordEmail(UUID actor, boolean enabled) {
        return Boolean.TRUE.equals(write.execute(status -> {
            if (repository.lockGuestPasswordEmailEnabled() != enabled) {
                repository.setGuestPasswordEmail(enabled, clock.instant().truncatedTo(ChronoUnit.MICROS), actor);
            }
            return enabled;
        }));
    }
}
