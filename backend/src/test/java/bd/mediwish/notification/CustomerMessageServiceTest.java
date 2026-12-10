package bd.mediwish.notification;

import bd.mediwish.notification.CustomerMessageViews.MessageKey;
import bd.mediwish.order.OrderNotFoundException;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/** Ticket 52 U1: the read and the follow-up over a mocked repository with a fixed clock. */
class CustomerMessageServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-10T08:50:00.123456789Z");
    private static final Instant STORED = Instant.parse("2026-12-10T08:50:00.123456Z");
    private final NotificationRepository repository = mock(NotificationRepository.class);
    private final CustomerMessageService service =
            new CustomerMessageService(repository, Clock.fixed(NOW, ZoneOffset.UTC));
    private final UUID order = UUID.randomUUID();
    private final UUID actor = UUID.randomUUID();
    private final List<CustomerMessageViews.CustomerMessage> items = List.of(CustomerMessageViews.message(
            "ORDER_PLACED", "SMS", "FAILED", "REJECTED", 1, STORED, STORED, "moderator.m"));

    @Test
    void theReadChecksTheOrderThenReadsItsMessages() {
        when(repository.orderExists(order)).thenReturn(true);
        when(repository.customerMessages(order)).thenReturn(items);
        assertThat(service.messages(order)).isEqualTo(new CustomerMessageViews.CustomerMessages(items, 1));

        when(repository.orderExists(order)).thenReturn(false);
        assertThatThrownBy(() -> service.messages(order)).isInstanceOf(OrderNotFoundException.class);
    }

    @Test
    void aFollowUpMarksEachListedPairAtTheClockTruncatedToMicrosThenRereads() {
        var placed = new MessageKey(NotificationEventType.ORDER_PLACED, NotificationChannel.SMS);
        var confirmed = new MessageKey(NotificationEventType.ORDER_CONFIRMED, NotificationChannel.EMAIL);
        when(repository.orderExists(order)).thenReturn(true);
        when(repository.customerMessages(order)).thenReturn(items);

        assertThat(service.followUp(order, List.of(placed, confirmed), actor))
                .isEqualTo(new CustomerMessageViews.CustomerMessages(items, 1));
        InOrder sequence = inOrder(repository);
        sequence.verify(repository).orderExists(order);
        sequence.verify(repository).followUp(order, placed, actor, STORED);
        sequence.verify(repository).followUp(order, confirmed, actor, STORED);
        sequence.verify(repository).customerMessages(order);
        verifyNoMoreInteractions(repository);
    }

    @Test
    void theUpdatesRunInEventThenChannelOrderWhateverTheRequestOrder() {
        var placedSms = new MessageKey(NotificationEventType.ORDER_PLACED, NotificationChannel.SMS);
        var placedEmail = new MessageKey(NotificationEventType.ORDER_PLACED, NotificationChannel.EMAIL);
        var confirmedEmail = new MessageKey(NotificationEventType.ORDER_CONFIRMED, NotificationChannel.EMAIL);
        when(repository.orderExists(order)).thenReturn(true);
        when(repository.customerMessages(order)).thenReturn(items);

        service.followUp(order, List.of(confirmedEmail, placedEmail, placedSms), actor);
        InOrder sequence = inOrder(repository);
        sequence.verify(repository).orderExists(order);
        sequence.verify(repository).followUp(order, placedSms, actor, STORED);
        sequence.verify(repository).followUp(order, placedEmail, actor, STORED);
        sequence.verify(repository).followUp(order, confirmedEmail, actor, STORED);
        sequence.verify(repository).customerMessages(order);
        verifyNoMoreInteractions(repository);
    }

    @Test
    void anUnknownOrderWritesNothing() {
        when(repository.orderExists(order)).thenReturn(false);
        assertThatThrownBy(() -> service.followUp(order, List.of(new MessageKey(NotificationEventType.ORDER_PLACED,
                NotificationChannel.SMS)), actor)).isInstanceOf(OrderNotFoundException.class);
        verify(repository).orderExists(order);
        verifyNoMoreInteractions(repository);
    }
}
