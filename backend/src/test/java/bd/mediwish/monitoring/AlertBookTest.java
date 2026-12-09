package bd.mediwish.monitoring;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static bd.mediwish.monitoring.OperationalAlert.DATABASE_UNAVAILABLE;
import static bd.mediwish.monitoring.OperationalAlert.NOTIFICATIONS_OVERDUE;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 53 U-53-02: the E11 dedupe state machine. {@code apply} returns every notice still due (new and not yet
 * accepted); {@code accepted} marks one sent.
 */
class AlertBookTest {
    private static final String A = "ops-a@example.test";
    private static final String B = "ops-b@example.test";
    private static final Instant T0 = Instant.parse("2026-12-09T08:15:00Z");
    private static final Map<OperationalAlert, String> OVERDUE = Map.of(NOTIFICATIONS_OVERDUE, "PT16M");

    @Test
    void okToFiringQueuesOneFiringNoticePerRecipientAndStayingFiringSendsNothing() {
        var book = new AlertBook(List.of(A, B));

        var firing = book.apply(OVERDUE, T0);

        assertThat(firing).extracting(AlertBook.Notice::recipient).containsExactlyInAnyOrder(A, B);
        assertThat(firing).allSatisfy(notice -> {
            assertThat(notice.alert()).isEqualTo(NOTIFICATIONS_OVERDUE);
            assertThat(notice.state()).isEqualTo(AlertBook.State.FIRING);
            assertThat(notice.since()).isEqualTo(T0);
            assertThat(notice.value()).isEqualTo("PT16M");
        });
        assertThat(firing).extracting(AlertBook.Notice::dedupeKey).doesNotHaveDuplicates().doesNotContainNull();
        firing.forEach(book::accepted);
        assertThat(book.active()).containsExactly(NOTIFICATIONS_OVERDUE);

        assertThat(book.apply(Map.of(NOTIFICATIONS_OVERDUE, "PT17M"), T0.plusSeconds(60))).isEmpty();
        assertThat(book.apply(OVERDUE, T0.plusSeconds(120))).isEmpty();
    }

    @Test
    void firingToOkQueuesOneResolvedNoticePerAcceptedRecipient() {
        var book = new AlertBook(List.of(A, B));
        book.apply(OVERDUE, T0).forEach(book::accepted);

        var resolved = book.apply(Map.of(), T0.plusSeconds(60));

        assertThat(resolved).extracting(AlertBook.Notice::recipient).containsExactlyInAnyOrder(A, B);
        assertThat(resolved).allSatisfy(notice -> {
            assertThat(notice.alert()).isEqualTo(NOTIFICATIONS_OVERDUE);
            assertThat(notice.state()).isEqualTo(AlertBook.State.RESOLVED);
        });
        resolved.forEach(book::accepted);
        assertThat(book.active()).isEmpty();
        assertThat(book.apply(Map.of(), T0.plusSeconds(120))).as("no reminder").isEmpty();
    }

    @Test
    void aNotAcceptedNoticeIsDueAgainWithTheSameKeyAndNeverDuplicatedAfterAcceptance() {
        var book = new AlertBook(List.of(A));
        var first = book.apply(OVERDUE, T0);
        assertThat(first).hasSize(1);

        var retried = book.apply(OVERDUE, T0.plusSeconds(60));
        assertThat(retried).singleElement().satisfies(notice -> {
            assertThat(notice.dedupeKey()).isEqualTo(first.getFirst().dedupeKey());
            assertThat(notice.since()).isEqualTo(T0);
        });
        book.accepted(retried.getFirst());

        assertThat(book.apply(OVERDUE, T0.plusSeconds(120))).isEmpty();
    }

    @Test
    void alertsAreIndependent() {
        var book = new AlertBook(List.of(A));
        book.apply(OVERDUE, T0).forEach(book::accepted);

        var second = book.apply(Map.of(NOTIFICATIONS_OVERDUE, "PT17M", DATABASE_UNAVAILABLE, "n/a"), T0.plusSeconds(60));
        assertThat(second).singleElement().satisfies(notice -> {
            assertThat(notice.alert()).isEqualTo(DATABASE_UNAVAILABLE);
            assertThat(notice.state()).isEqualTo(AlertBook.State.FIRING);
        });
        second.forEach(book::accepted);

        var resolved = book.apply(Map.of(NOTIFICATIONS_OVERDUE, "PT18M"), T0.plusSeconds(120));
        assertThat(resolved).singleElement().satisfies(notice -> {
            assertThat(notice.alert()).isEqualTo(DATABASE_UNAVAILABLE);
            assertThat(notice.state()).isEqualTo(AlertBook.State.RESOLVED);
        });
        assertThat(book.active()).containsExactly(NOTIFICATIONS_OVERDUE);
    }

    @Test
    void clearingDropsUnsentFiringNoticesAndResolvesOnlyForRecipientsWhoseFiringWasAccepted() {
        var book = new AlertBook(List.of(A, B));
        book.apply(OVERDUE, T0).stream().filter(notice -> notice.recipient().equals(A)).forEach(book::accepted);

        var resolved = book.apply(Map.of(), T0.plusSeconds(60));

        assertThat(resolved).singleElement().satisfies(notice -> {
            assertThat(notice.recipient()).isEqualTo(A);
            assertThat(notice.state()).isEqualTo(AlertBook.State.RESOLVED);
        });
        resolved.forEach(book::accepted);
        assertThat(book.apply(Map.of(), T0.plusSeconds(120))).as("B's firing notice was dropped").isEmpty();
    }

    @Test
    void aNewEpisodeGetsNewKeys() {
        var book = new AlertBook(List.of(A));
        var first = book.apply(OVERDUE, T0);
        first.forEach(book::accepted);
        book.apply(Map.of(), T0.plusSeconds(60)).forEach(book::accepted);

        var reopened = book.apply(OVERDUE, T0.plusSeconds(120));

        assertThat(reopened).singleElement().satisfies(notice -> {
            assertThat(notice.state()).isEqualTo(AlertBook.State.FIRING);
            assertThat(notice.since()).isEqualTo(T0.plusSeconds(120));
            assertThat(notice.dedupeKey()).isNotEqualTo(first.getFirst().dedupeKey());
        });
    }

    @Test
    void anUnsentResolvedNoticeOfAnEarlierEpisodeIsDueBeforeTheReopenedFiringNotice() {
        var book = new AlertBook(List.of(A));
        book.apply(OVERDUE, T0).forEach(book::accepted);
        book.apply(Map.of(), T0.plusSeconds(60));

        var due = book.apply(OVERDUE, T0.plusSeconds(120));

        assertThat(due).extracting(AlertBook.Notice::state)
                .containsExactly(AlertBook.State.RESOLVED, AlertBook.State.FIRING);
        assertThat(due).extracting(AlertBook.Notice::since).containsExactly(T0.plusSeconds(60), T0.plusSeconds(120));
    }

    @Test
    void withoutRecipientsAnAlertIsTrackedButNoNoticeIsQueued() {
        var book = new AlertBook(List.of());

        assertThat(book.apply(OVERDUE, T0)).isEmpty();
        assertThat(book.active()).containsExactly(NOTIFICATIONS_OVERDUE);
        assertThat(book.apply(Map.of(), T0.plusSeconds(60))).isEmpty();
        assertThat(book.active()).isEmpty();
    }
}
