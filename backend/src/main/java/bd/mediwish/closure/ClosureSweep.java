package bd.mediwish.closure;

import bd.mediwish.user.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.UUID;

/**
 * Completes Account Closure for accounts whose last open item has resolved (Ticket 47), including accounts already
 * waiting when the sweep first runs (its first pass at start-up is the one-time catch-up). One pass ({@link #runOnce})
 * pages through every {@code CLOSURE_REQUESTED} account by keyset (a page of ids after the last id seen, in id order,
 * until a short page) and completes each in its own transaction through {@link AccountClosureCompletion}, so no
 * connection is held between accounts and a failure rolls back that account only. A failing account is logged as the
 * fixed line {@code closure.sweep.failed error=<exception class>} (no id, contact or message) and retried on the next
 * pass; a pass never stops on a failure. This method is not transactional.
 */
@Component
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class ClosureSweep {
    private static final Logger LOGGER = LoggerFactory.getLogger(ClosureSweep.class);
    private static final int PAGE_SIZE = 100;
    /** The nil UUID sorts before every account id, so the first page needs no null comparison in SQL. */
    private static final UUID START = new UUID(0L, 0L);

    /** What one pass did: accounts completed, still waiting, skipped (not a Customer) and failed. */
    public record Pass(int completed, int waiting, int skipped, int failed) {}

    private final UserRepository users;
    private final AccountClosureCompletion completion;
    private final ClosureProperties properties;
    private final int pageSize;

    @Autowired
    ClosureSweep(UserRepository users, AccountClosureCompletion completion, ClosureProperties properties) {
        this(users, completion, properties, PAGE_SIZE);
    }

    /** {@code pageSize} lets the unit test page over a few ids. */
    ClosureSweep(UserRepository users, AccountClosureCompletion completion, ClosureProperties properties, int pageSize) {
        this.users = users;
        this.completion = completion;
        this.properties = properties;
        this.pageSize = pageSize;
    }

    /** The scheduler's entry; {@code app.closure.sweep-enabled=false} only stops this process from sweeping. */
    @Scheduled(fixedDelayString = "${app.closure.sweep-interval}")
    void poll() {
        if (properties.sweepEnabled()) runOnce();
    }

    /** One full pass over the waiting accounts; the tests call this directly. */
    public Pass runOnce() {
        int completed = 0, waiting = 0, skipped = 0, failed = 0;
        UUID after = START;
        List<UUID> page;
        do {
            page = users.findClosingIdsAfter(after, pageSize);
            for (UUID id : page) {
                try {
                    switch (completion.complete(id)) {
                        case COMPLETE -> completed++;
                        case WAITING -> waiting++;
                        case SKIPPED_NOT_CUSTOMER -> skipped++;
                        default -> { }
                    }
                } catch (RuntimeException failure) {
                    failed++;
                    LOGGER.warn("closure.sweep.failed error={}", failure.getClass().getName());
                }
            }
            if (!page.isEmpty()) after = page.get(page.size() - 1);
        } while (page.size() == pageSize);
        return new Pass(completed, waiting, skipped, failed);
    }
}
