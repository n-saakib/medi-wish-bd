package bd.mediwish.settings;

import org.slf4j.MDC;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

/**
 * Ticket 32 Admin store settings (plan D1, D2): the guest-password email option, default off. A read joins the caller's
 * transaction when there is one (checkout and the send re-check it there). A change locks the row and writes the value,
 * the time and the Admin only when the value differs; the same value is a no-op. Last write wins. Ticket 38 adds the
 * self-service cancellation cutoff (plan D1, D6, D7, D20): a plain read for the customer views, a {@code FOR SHARE} read
 * that only a cancel's own transaction may make, and a change that locks the row, then takes the time, and writes the
 * value with one audit row (old, new, Admin, time, request id) only when it differs. A cutoff change writes no Order and
 * schedules nothing (D8); it never touches the guest email option's columns.
 */
@Service
public class StoreSettingsService {
    /** D20: the most cutoff changes the setting read returns. */
    static final int CUTOFF_CHANGES_LIMIT = 20;

    private final StoreSettingsRepository repository;
    private final Clock clock;
    private final TransactionTemplate read;
    private final TransactionTemplate write;

    /** Ticket 38 section 4.2: the current cutoff and the newest changes first. */
    record CutoffSetting(Cutoff cutoff, List<CutoffChange> changes) {}

    /** One recorded cutoff change; {@code actor} is the Admin's username, {@code null} once the account is deleted. */
    record CutoffChange(String at, Cutoff oldCutoff, Cutoff newCutoff, String actor) {}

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

    /** Ticket 38: the current cutoff for a customer view, read in the caller's transaction when there is one. */
    public Cutoff cancellationCutoff() {
        return read.execute(status -> repository.cutoff());
    }

    /**
     * Ticket 38 D6: the cutoff a self-service cancel applies, read {@code FOR SHARE} after the caller's Order lock, so a
     * change committed first applies and one in flight waits for the cancel. Outside a transaction the shared lock would
     * end at once, so the call is refused ({@code IllegalTransactionStateException}).
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public Cutoff cutoffForCancel() {
        return repository.cutoffForShare();
    }

    /** Ticket 38: the Admin's setting read, the cutoff and the newest {@value #CUTOFF_CHANGES_LIMIT} changes. */
    CutoffSetting cancellationCutoffSetting() {
        return read.execute(status -> setting());
    }

    /**
     * Ticket 38 D7: sets the cutoff for {@code actor} and answers the setting now stored. The row is locked before the
     * time is taken, so concurrent changes are recorded in commit order, each with its true old value.
     */
    CutoffSetting setCancellationCutoff(Cutoff cutoff, UUID actor) {
        return write.execute(status -> {
            Cutoff current = repository.lockCutoff();
            if (current != cutoff) {
                var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
                repository.setCutoff(cutoff);
                repository.insertCutoffChange(UUID.randomUUID(), current, cutoff, actor, now, MDC.get("requestId"));
            }
            return setting();
        });
    }

    private CutoffSetting setting() {
        return new CutoffSetting(repository.cutoff(), repository.cutoffChanges(CUTOFF_CHANGES_LIMIT));
    }
}
