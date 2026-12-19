package bd.mediwish.closure;

import bd.mediwish.user.UserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.scheduling.annotation.Scheduled;

import java.lang.reflect.Modifier;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 47 U-B6: the sweep over mocked collaborators. One pass pages through every waiting account by keyset (a page
 * of candidate ids after the last id seen, in id order, until a short page), completes each through
 * {@code AccountClosureCompletion.complete} (its own transaction through the proxy), never stops on a failing account,
 * and logs only the fixed line {@code closure.sweep.failed error=<exception class>}. {@code poll()} does nothing when
 * the sweep is disabled; {@code runOnce()} is public for the tests that drive a pass.
 */
@ExtendWith(OutputCaptureExtension.class)
class ClosureSweepTest {
    private static final String FAILED = "closure.sweep.failed error=";
    /** The first page starts after the nil UUID, which no account can have (so the SQL never compares with null). */
    private static final UUID NIL = new UUID(0L, 0L);

    private final UserRepository users = mock(UserRepository.class);
    private final AccountClosureCompletion completion = mock(AccountClosureCompletion.class);

    private ClosureSweep sweep(boolean enabled, int pageSize) {
        return new ClosureSweep(users, completion, new ClosureProperties(enabled, Duration.ofMinutes(1)), pageSize);
    }

    /** {@code count} ids in ascending order (the order the query returns them in). */
    private static List<UUID> ids(int count) {
        var ids = new ArrayList<UUID>();
        for (int i = 1; i <= count; i++) ids.add(new UUID(0L, i));
        return ids;
    }

    /** A candidate query that serves {@code all} by keyset: the ids after {@code after}, at most {@code limit}. */
    private void candidates(List<UUID> all) {
        when(users.findClosingIdsAfter(any(), anyInt())).thenAnswer(call -> {
            UUID after = call.getArgument(0);
            int limit = call.getArgument(1);
            int from = after.equals(NIL) ? 0 : all.indexOf(after) + 1;
            return all.subList(Math.min(from, all.size()), Math.min(from + limit, all.size()));
        });
    }

    @Test
    void aPassPagesThroughEveryCandidateOnceInOrderUntilAShortPage() {
        var all = ids(5);
        candidates(all);
        when(completion.complete(any())).thenReturn(ClosureOutcome.COMPLETE);

        var pass = sweep(true, 2).runOnce();

        assertThat(pass).isEqualTo(new ClosureSweep.Pass(5, 0, 0, 0));
        InOrder order = inOrder(users, completion);
        order.verify(users).findClosingIdsAfter(NIL, 2);
        order.verify(completion).complete(all.get(0));
        order.verify(completion).complete(all.get(1));
        order.verify(users).findClosingIdsAfter(all.get(1), 2);
        order.verify(completion).complete(all.get(2));
        order.verify(completion).complete(all.get(3));
        order.verify(users).findClosingIdsAfter(all.get(3), 2);
        order.verify(completion).complete(all.get(4));
        verify(users, times(3)).findClosingIdsAfter(any(), anyInt());
        verify(completion, times(5)).complete(any());
    }

    @Test
    void aFullLastPageIsFollowedByOneEmptyQueryThenTheCallEnds() {
        var all = ids(4);
        candidates(all);
        when(completion.complete(any())).thenReturn(ClosureOutcome.COMPLETE);

        sweep(true, 2).runOnce();

        verify(users, times(3)).findClosingIdsAfter(any(), eq(2));
        verify(users).findClosingIdsAfter(all.get(3), 2);
        verify(completion, times(4)).complete(any());
    }

    @Test
    void noWaitingAccountIsOneQueryAndNoCompletion() {
        candidates(List.of());

        sweep(true, 100).runOnce();

        verify(users).findClosingIdsAfter(NIL, 100);
        verifyNoInteractions(completion);
    }

    @Test
    void thePublicConstructorPagesByOneHundred() {
        candidates(List.of());

        new ClosureSweep(users, completion, new ClosureProperties(true, Duration.ofMinutes(1))).runOnce();

        verify(users).findClosingIdsAfter(NIL, 100);
    }

    @Test
    void aFailingAccountIsLoggedByClassOnlyAndTheRestOfThePassStillRuns(CapturedOutput output) {
        var all = ids(3);
        candidates(all);
        when(completion.complete(all.get(0))).thenReturn(ClosureOutcome.COMPLETE);
        when(completion.complete(all.get(1)))
                .thenThrow(new DataAccessResourceFailureException("synthetic detail 01712345678 secret@example.test"));
        when(completion.complete(all.get(2))).thenReturn(ClosureOutcome.COMPLETE);

        var pass = sweep(true, 2).runOnce();

        assertThat(pass).isEqualTo(new ClosureSweep.Pass(2, 0, 0, 1));
        verify(completion).complete(all.get(0));
        verify(completion).complete(all.get(1));
        verify(completion).complete(all.get(2));
        assertThat(output.getAll()).contains(FAILED + DataAccessResourceFailureException.class.getName());
        assertThat(output.getAll().split(FAILED, -1)).as("exactly one fixed line").hasSize(2);
        assertThat(output.getAll()).doesNotContain(all.get(1).toString(), "synthetic detail", "01712345678",
                "secret@example.test");
    }

    @Test
    void aFailureOnTheLastAccountOfAPageDoesNotEndThePaging() {
        var all = ids(4);
        candidates(all);
        when(completion.complete(all.get(1))).thenThrow(new IllegalStateException("synthetic"));
        when(completion.complete(all.get(0))).thenReturn(ClosureOutcome.COMPLETE);
        when(completion.complete(all.get(2))).thenReturn(ClosureOutcome.COMPLETE);
        when(completion.complete(all.get(3))).thenReturn(ClosureOutcome.COMPLETE);

        sweep(true, 2).runOnce();

        verify(completion, times(4)).complete(any());
        verify(users).findClosingIdsAfter(all.get(1), 2);
    }

    @Test
    void waitingAndSkippedAreCountedAndAreNotFailures(CapturedOutput output) {
        var all = ids(4);
        candidates(all);
        when(completion.complete(all.get(0))).thenReturn(ClosureOutcome.WAITING);
        when(completion.complete(all.get(1))).thenReturn(ClosureOutcome.SKIPPED_NOT_CUSTOMER);
        when(completion.complete(all.get(2))).thenReturn(ClosureOutcome.ALREADY_CLOSED);
        when(completion.complete(all.get(3))).thenReturn(ClosureOutcome.COMPLETE);

        var pass = sweep(true, 100).runOnce();

        assertThat(pass.completed()).isEqualTo(1);
        assertThat(pass.waiting()).isEqualTo(1);
        assertThat(pass.skipped()).isEqualTo(1);
        assertThat(pass.failed()).isZero();
        verify(completion, times(4)).complete(any());
        assertThat(output.getAll()).doesNotContain(FAILED);
    }

    @Test
    void pollDoesNothingWhenTheSweepIsDisabled() {
        candidates(ids(2));

        sweep(false, 100).poll();

        verifyNoInteractions(users, completion);
    }

    @Test
    void pollRunsOnePassWhenTheSweepIsEnabled() {
        var all = ids(2);
        candidates(all);
        when(completion.complete(any())).thenReturn(ClosureOutcome.COMPLETE);

        sweep(true, 100).poll();

        verify(completion).complete(all.get(0));
        verify(completion).complete(all.get(1));
        verify(completion, never()).complete(eq(new UUID(1L, 1L)));
    }

    @Test
    void runOnceIsPublicAndPollIsScheduledByTheIntervalPropertyWithNoInitialDelay() throws Exception {
        assertThat(Modifier.isPublic(ClosureSweep.class.getModifiers())).as("public class").isTrue();
        assertThat(Modifier.isPublic(ClosureSweep.class.getMethod("runOnce").getModifiers())).as("public runOnce").isTrue();

        var scheduled = ClosureSweep.class.getDeclaredMethod("poll").getAnnotation(Scheduled.class);
        assertThat(scheduled).as("@Scheduled on poll").isNotNull();
        assertThat(scheduled.fixedDelayString()).isEqualTo("${app.closure.sweep-interval}");
        // No initial delay: the first pass at start-up is the one-time catch-up (46 OQ6).
        assertThat(scheduled.initialDelayString()).isEmpty();
        assertThat(scheduled.initialDelay()).isEqualTo(-1L);
    }
}
