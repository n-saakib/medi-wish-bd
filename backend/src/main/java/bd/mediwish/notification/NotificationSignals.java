package bd.mediwish.notification;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.MeterBinder;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Ticket 53 background-work signals of the notification feature: the in-memory worker heartbeat of this process, a
 * failure counter per worker step and one read-only backlog statement. The monitor reads them; it never queries the
 * notification tables itself. Meters: {@code mediwish.notifications.worker.heartbeat.age} (seconds, {@code NaN} when
 * the worker is disabled or never ran) and {@code mediwish.notifications.worker.failures} (tag {@code step} only).
 */
@Component
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class NotificationSignals implements MeterBinder {
    /** The worker steps whose failure is counted; every counter exists from the start, at zero. */
    static final List<String> STEPS = List.of("recover", "fan-out", "claim", "deliver", "facts", "record");

    /** This process's worker: enabled here, its latest completed pass start (or none) and when these signals began. */
    public record Worker(boolean enabled, Instant lastPassAt, Instant createdAt) {}

    /**
     * The age of the oldest overdue work at each stage ({@code null} when none): due {@code PENDING} deliveries,
     * expired {@code SENDING} leases and outbox events not yet fanned out; and the deliveries exhausted recently by a
     * service fault.
     */
    public record Backlog(Duration due, Duration expiredLease, Duration queued, long recentlyExhausted) {
        /** The oldest of the three stages, or {@code null} when nothing is overdue. */
        public Duration oldest() {
            return Stream.of(due, expiredLease, queued).filter(Objects::nonNull).max(Duration::compareTo).orElse(null);
        }
    }

    private final NotificationRepository repository;
    private final NotificationProperties properties;
    private final TransactionTemplate read;
    private final Clock clock;
    private final Instant createdAt;
    private final AtomicReference<Instant> lastPassAt = new AtomicReference<>();
    private volatile Map<String, Counter> failures = Map.of();

    public NotificationSignals(NotificationRepository repository, NotificationProperties properties,
                               PlatformTransactionManager transactions, Clock clock) {
        this.repository = repository;
        this.properties = properties;
        this.clock = clock;
        this.createdAt = clock.instant();
        this.read = new TransactionTemplate(transactions);
        this.read.setReadOnly(true);
        this.read.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    @Override
    public void bindTo(MeterRegistry registry) {
        Gauge.builder("mediwish.notifications.worker.heartbeat.age", this, NotificationSignals::heartbeatAge)
                .baseUnit("seconds").register(registry);
        failures = STEPS.stream().collect(Collectors.toUnmodifiableMap(Function.identity(), step ->
                Counter.builder("mediwish.notifications.worker.failures").tag("step", step).register(registry)));
    }

    public Worker worker() {
        return new Worker(properties.workerEnabled(), lastPassAt.get(), createdAt);
    }

    /** Reads the backlog at {@code now}, counting exhausted deliveries updated after {@code exhaustedSince}. */
    public Backlog backlog(Instant now, Instant exhaustedSince) {
        return read.execute(status -> repository.backlog(now, exhaustedSince));
    }

    /** Records a finished worker pass that started at {@code at}; the heartbeat never moves backwards. */
    void passCompleted(Instant at) {
        lastPassAt.accumulateAndGet(at, (stored, given) -> stored == null || given.isAfter(stored) ? given : stored);
    }

    void stepFailed(String step) {
        Counter counter = failures.get(step);
        if (counter != null) counter.increment();
    }

    private double heartbeatAge() {
        Instant last = lastPassAt.get();
        if (!properties.workerEnabled() || last == null) return Double.NaN;
        return Duration.between(last, clock.instant()).toNanos() / 1e9;
    }
}
