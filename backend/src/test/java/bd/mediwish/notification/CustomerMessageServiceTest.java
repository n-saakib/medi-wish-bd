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
            "ORDER_PLACED", "SMS", 1, "FAILED", "REJECTED", 1, STORED, STORED, "moderator.m"));

    @Test
    void theReadChecksTheOrderThenReadsItsMessages() {
        when(repository.orderExists(order)).thenReturn(true);
        when(repository.customerMessages(order)).thenReturn(items);
        assertThat(service.messages(order)).isEqualTo(new CustomerMessageViews.CustomerMessages(items, 1));

        when(repository.orderExists(order)).thenReturn(false);
        assertThatThrownBy(() -> service.messages(order)).isInstanceOf(OrderNotFoundException.class);
    }

    @Test
    void aFollowUpMarksEachListedTripleAtTheClockTruncatedToMicrosThenRereads() {
        var placed = key(NotificationEventType.ORDER_PLACED, NotificationChannel.SMS, 1);
        var confirmed = key(NotificationEventType.ORDER_CONFIRMED, NotificationChannel.EMAIL, 1);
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
    void theUpdatesRunInEventThenChannelThenOccurrenceOrderWhateverTheRequestOrder() {
        var placedSms = key(NotificationEventType.ORDER_PLACED, NotificationChannel.SMS, 1);
        var placedEmail = key(NotificationEventType.ORDER_PLACED, NotificationChannel.EMAIL, 1);
        var confirmedEmail = key(NotificationEventType.ORDER_CONFIRMED, NotificationChannel.EMAIL, 1);
        var outSms1 = key(NotificationEventType.ORDER_OUT_FOR_DELIVERY, NotificationChannel.SMS, 1);
        var outSms2 = key(NotificationEventType.ORDER_OUT_FOR_DELIVERY, NotificationChannel.SMS, 2);
        var outSms10 = key(NotificationEventType.ORDER_OUT_FOR_DELIVERY, NotificationChannel.SMS, 10);
        var outEmail1 = key(NotificationEventType.ORDER_OUT_FOR_DELIVERY, NotificationChannel.EMAIL, 1);
        var failedSms2 = key(NotificationEventType.ORDER_DELIVERY_FAILED, NotificationChannel.SMS, 2);
        var returnedSms = key(NotificationEventType.ORDER_RETURNED, NotificationChannel.SMS, 1);
        when(repository.orderExists(order)).thenReturn(true);
        when(repository.customerMessages(order)).thenReturn(items);

        service.followUp(order, List.of(returnedSms, outEmail1, failedSms2, outSms10, confirmedEmail, outSms2,
                placedEmail, outSms1, placedSms), actor);
        InOrder sequence = inOrder(repository);
        sequence.verify(repository).orderExists(order);
        for (var expected : List.of(placedSms, placedEmail, confirmedEmail, outSms1, outSms2, outSms10, outEmail1,
                failedSms2, returnedSms)) {
            sequence.verify(repository).followUp(order, expected, actor, STORED);
        }
        sequence.verify(repository).customerMessages(order);
        verifyNoMoreInteractions(repository);
    }

    @Test
    void anUnknownOrderWritesNothing() {
        when(repository.orderExists(order)).thenReturn(false);
        assertThatThrownBy(() -> service.followUp(order, List.of(key(NotificationEventType.ORDER_PLACED,
                NotificationChannel.SMS, 1)), actor)).isInstanceOf(OrderNotFoundException.class);
        verify(repository).orderExists(order);
        verifyNoMoreInteractions(repository);
    }

    private static MessageKey key(NotificationEventType event, NotificationChannel channel, int occurrence) {
        return new MessageKey(event, channel, occurrence);
    }
}
