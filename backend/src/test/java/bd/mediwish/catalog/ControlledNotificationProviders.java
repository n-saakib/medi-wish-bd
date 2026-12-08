package bd.mediwish.catalog;

import bd.mediwish.notification.EmailTransport;
import bd.mediwish.notification.SendResult;
import bd.mediwish.notification.SmsGateway;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Ticket 26 controlled SMS and email providers. Explicit launch source only (as {@link MovableDiscountCalendar}): never
 * component-scanned. The recorder and per-channel scripts are static, so they survive {@code TestApplication.restart()}
 * and are shared by two processes on one schema; each test calls {@link #reset()} first. Unscripted calls are accepted.
 */
final class ControlledNotificationProviders {
    /**
     * Safety net only: a {@code HOLD} gives up after this so a forgotten release cannot hang the build. Well above the
     * slowest held step (a restart, nine placements) on a loaded machine; every test releases in {@code finally} and
     * {@link #reset()} releases too, and no test relies on the bound expiring.
     */
    static final Duration HOLD_BOUND = Duration.ofSeconds(60);

    static final Step ACCEPT = new Step(Step.Kind.ACCEPT, null);
    static final Step REJECT = new Step(Step.Kind.REJECT, null);
    static final Step UNAVAILABLE = new Step(Step.Kind.UNAVAILABLE, null);
    static final Step UNKNOWN = new Step(Step.Kind.UNKNOWN, null);
    static final Step THROW = new Step(Step.Kind.THROW, null);
    static final Step HOLD = new Step(Step.Kind.HOLD, null);

    private static final List<Call> CALLS = new ArrayList<>();
    private static final Map<String, Deque<Step>> SCRIPTS = new HashMap<>();
    private static CountDownLatch held = new CountDownLatch(1);
    private static CountDownLatch released = new CountDownLatch(1);

    /**
     * One scripted provider answer; {@code callback} is set only for {@code RUN_AFTER_RECEIPT}, and {@code after} only
     * for a {@code HOLD} that releases with another answer than Accepted.
     */
    record Step(Kind kind, Runnable callback, Step after) {
        enum Kind { ACCEPT, REJECT, UNAVAILABLE, UNKNOWN, THROW, HOLD, RUN_AFTER_RECEIPT }

        Step(Kind kind, Runnable callback) { this(kind, callback, null); }

        static Step named(String kind) { return new Step(Kind.valueOf(kind), null); }
    }

    /** Records the call, runs {@code callback} (for example {@code proxy::disconnect}), then accepts. */
    static Step runAfterReceipt(Runnable callback) { return new Step(Step.Kind.RUN_AFTER_RECEIPT, callback); }

    /** A {@code HOLD} that, once released, answers as {@code result} (for example {@link #REJECT}) instead of Accepted. */
    static Step holdThen(Step result) { return new Step(Step.Kind.HOLD, null, result); }

    /** One provider call with the keys of a capture file; {@code subject} is null for SMS. */
    record Call(String channel, String dedupeKey, String recipient, String subject, String text) {}

    @Bean
    @Primary
    SmsGateway controlledSmsGateway() {
        return sms -> respond("SMS", sms.dedupeKey(), sms.to(), null, sms.text());
    }

    @Bean
    @Primary
    EmailTransport controlledEmailTransport() {
        return email -> respond("EMAIL", email.dedupeKey(), email.to(), email.subject(), email.body());
    }

    /** Clears calls and scripts, releases any held send and arms a fresh hold. */
    static synchronized void reset() {
        CALLS.clear();
        SCRIPTS.clear();
        released.countDown();
        held = new CountDownLatch(1);
        released = new CountDownLatch(1);
    }

    /** Appends steps to the channel's ({@code SMS} or {@code EMAIL}) script, consumed one per call. */
    static synchronized void script(String channel, Step... steps) {
        SCRIPTS.computeIfAbsent(channel, ignored -> new ArrayDeque<>()).addAll(Arrays.asList(steps));
    }

    static synchronized List<Call> calls() { return List.copyOf(CALLS); }

    /** Every call that carried {@code dedupeKey}: a resend of one delivery repeats its key. */
    static List<Call> calls(String dedupeKey) {
        return calls().stream().filter(call -> call.dedupeKey().equals(dedupeKey)).toList();
    }

    /** Waits until a {@code HOLD} step has been reached. */
    static boolean awaitHeld(Duration timeout) throws InterruptedException {
        CountDownLatch current;
        synchronized (ControlledNotificationProviders.class) { current = held; }
        return current.await(timeout.toMillis(), TimeUnit.MILLISECONDS);
    }

    /** Releases the current held send and every later {@code HOLD} until the next {@link #reset()}. */
    static synchronized void release() { released.countDown(); }

    static SendResult respond(String channel, String dedupeKey, String recipient, String subject, String text) {
        Step step;
        CountDownLatch heldSignal;
        CountDownLatch release;
        synchronized (ControlledNotificationProviders.class) {
            CALLS.add(new Call(channel, dedupeKey, recipient, subject, text));
            Deque<Step> script = SCRIPTS.get(channel);
            step = script == null || script.isEmpty() ? ACCEPT : script.removeFirst();
            heldSignal = held;
            release = released;
        }
        return answer(step, heldSignal, release);
    }

    private static SendResult answer(Step step, CountDownLatch heldSignal, CountDownLatch release) {
        return switch (step.kind()) {
            case ACCEPT -> new SendResult.Accepted();
            case REJECT -> new SendResult.Rejected();
            case UNAVAILABLE -> new SendResult.Unavailable();
            case UNKNOWN -> new SendResult.Unknown();
            case THROW -> throw new IllegalStateException("Controlled provider failure");
            case HOLD -> {
                heldSignal.countDown();
                try {
                    release.await(HOLD_BOUND.toMillis(), TimeUnit.MILLISECONDS);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                }
                yield step.after() == null ? new SendResult.Accepted() : answer(step.after(), heldSignal, release);
            }
            case RUN_AFTER_RECEIPT -> {
                step.callback().run();
                yield new SendResult.Accepted();
            }
        };
    }
}
