package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationFailedException;
import bd.mediwish.auth.RecoveryCommandConflictException;
import bd.mediwish.auth.TooManyAttemptsException;
import bd.mediwish.notification.EmailTransport;
import bd.mediwish.notification.OutgoingEmail;
import bd.mediwish.notification.SendResult;
import bd.mediwish.settings.StoreSettingsService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.slf4j.MDC;
import org.springframework.context.support.ResourceBundleMessageSource;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import java.util.Locale;

/**
 * Ticket 32 U1 (plan D7, D8): the order of checks, replay without a send, the outcome mapping, and that the only
 * recipient is the Order's stored checkout email.
 */
class GuestPasswordEmailServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-09T05:10:02.000001789Z");
    private static final Instant STORED = Instant.parse("2026-12-09T05:10:02.000001Z");
    private static final String SCOPE = "s".repeat(64);
    private static final String CLIENT = "203.0.113.7";
    private static final String TRACKING = "MW-7K3Q-92XD";
    private static final String PASSWORD = "Q7NB3XKF8MPA";
    private static final String EMAIL = "guest@example.com";

    private final UUID orderId = UUID.randomUUID();
    private final UUID commandId = UUID.randomUUID();
    private final GuestPasswordEmailRepository repository = mock(GuestPasswordEmailRepository.class);
    private final GuestLookupLimiter limiter = mock(GuestLookupLimiter.class);
    private final PasswordEncoder passwords = mock(PasswordEncoder.class);
    private final StoreSettingsService settings = mock(StoreSettingsService.class);
    private final EmailTransport transport = mock(EmailTransport.class);
    private final PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
    private final TransactionStatus status = mock(TransactionStatus.class);
    private final GuestPasswordEmailMessages messages = spy(new GuestPasswordEmailMessages(messageSource()));
    private final GuestPasswordEmailService service = new GuestPasswordEmailService(repository, limiter, passwords,
            settings, transport, messages, transactions, Clock.fixed(NOW, ZoneOffset.UTC), new SecureRandom());
    private final GuestPasswordEmailRequests.Send command =
            new GuestPasswordEmailRequests.Send(commandId, TRACKING, PASSWORD);

    @BeforeEach
    void ready() {
        when(transactions.getTransaction(any())).thenReturn(status);
        when(limiter.tryAcquire(TRACKING, CLIENT)).thenReturn(true);
        when(repository.credential(TRACKING, SCOPE))
                .thenReturn(Optional.of(new GuestPasswordEmailRepository.Credential(orderId, "$argon2id$v", 2)));
        when(passwords.matches(PASSWORD, "$argon2id$v")).thenReturn(true);
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordEmailRepository.Locked(2, EMAIL)));
        when(repository.findCommand(commandId)).thenReturn(Optional.empty());
        when(settings.guestPasswordEmailEnabled()).thenReturn(true);
        when(repository.attempts(orderId)).thenReturn(0L);
        when(repository.finish(eq(commandId), anyString(), any())).thenReturn(1);
        when(transport.send(any())).thenReturn(new SendResult.Accepted());
    }

    @AfterEach
    void clearMdc() {
        MDC.remove("requestId");
    }

    @Test
    void aSendRecordsSendingThenSendsOutsideTransactionsToTheStoredEmailOnlyAndRecordsSent() {
        MDC.put("requestId", "req-32");
        var result = service.send(SCOPE, command, CLIENT);

        assertThat(result).isEqualTo(new GuestPasswordEmailService.Result(commandId, "SENT", false));
        InOrder order = inOrder(limiter, transactions, repository, passwords, settings, transport);
        order.verify(limiter).tryAcquire(TRACKING, CLIENT);
        order.verify(transactions).getTransaction(any());
        order.verify(repository).credential(TRACKING, SCOPE);
        order.verify(transactions).commit(status);
        order.verify(passwords).matches(PASSWORD, "$argon2id$v");
        order.verify(transactions).getTransaction(any());
        order.verify(repository).lock(orderId);
        order.verify(repository).findCommand(commandId);
        order.verify(settings).guestPasswordEmailEnabled();
        order.verify(repository).attempts(orderId);
        var messageId = ArgumentCaptor.forClass(String.class);
        order.verify(repository).insert(eq(commandId), eq(orderId), eq(2), messageId.capture(), eq(STORED),
                eq("req-32"));
        order.verify(transactions).commit(status);
        var email = ArgumentCaptor.forClass(OutgoingEmail.class);
        order.verify(transport).send(email.capture());
        order.verify(transactions).getTransaction(any());
        order.verify(repository).finish(commandId, "SENT", STORED);
        order.verify(transactions).commit(status);

        assertThat(messageId.getValue()).matches("[0-9A-HJKMNP-TV-Z]{20}");
        var sent = email.getValue();
        assertThat(sent.to()).isEqualTo(EMAIL);
        assertThat(sent.dedupeKey()).isEqualTo(messageId.getValue());
        assertThat(sent.subject()).doesNotContain("Q7NB", TRACKING);
        assertThat(sent.body()).contains(TRACKING, "Q7NB-3XKF-8MPA");
        assertThat(sent.toString()).doesNotContain(EMAIL, "Q7NB", TRACKING);
    }

    @Test
    void theLimiterComesBeforeAnyReadAndAForeignOrUnknownOrderFailsWithoutArgon2() {
        when(limiter.tryAcquire(TRACKING, CLIENT)).thenReturn(false);
        assertThatThrownBy(() -> service.send(SCOPE, command, CLIENT)).isInstanceOf(TooManyAttemptsException.class);
        verifyNoInteractions(repository, passwords, transport, transactions);

        when(limiter.tryAcquire(TRACKING, CLIENT)).thenReturn(true);
        when(repository.credential(TRACKING, SCOPE)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.send(SCOPE, command, CLIENT))
                .isInstanceOf(AuthenticationFailedException.class);
        verifyNoInteractions(passwords, transport);
        verify(repository, never()).lock(any());
    }

    @Test
    void aWrongPasswordFailsBeforeTheLock() {
        when(passwords.matches(PASSWORD, "$argon2id$v")).thenReturn(false);
        assertThatThrownBy(() -> service.send(SCOPE, command, CLIENT))
                .isInstanceOf(AuthenticationFailedException.class);
        verify(repository, never()).lock(any());
        verifyNoInteractions(transport);
    }

    @Test
    void aRecordedCommandReplaysBeforeEveryOtherCheckAndNeverSends() {
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordEmailRepository.Locked(3, null)));
        when(settings.guestPasswordEmailEnabled()).thenReturn(false);
        when(repository.attempts(orderId)).thenReturn(9L);
        for (String state : new String[] {"SENT", "FAILED", "UNKNOWN", "SENDING"}) {
            when(repository.findCommand(commandId))
                    .thenReturn(Optional.of(new GuestPasswordEmailRepository.Recorded(orderId, state)));
            assertThat(service.send(SCOPE, command, CLIENT)).isEqualTo(new GuestPasswordEmailService.Result(commandId,
                    state.equals("SENDING") ? "UNKNOWN" : state, true));
        }
        when(repository.findCommand(commandId))
                .thenReturn(Optional.of(new GuestPasswordEmailRepository.Recorded(UUID.randomUUID(), "SENT")));
        assertThatThrownBy(() -> service.send(SCOPE, command, CLIENT))
                .isInstanceOf(RecoveryCommandConflictException.class);
        verifyNoInteractions(transport, settings);
        verify(repository, never()).attempts(any());
        verify(repository, never()).insert(any(), any(), anyInt(), any(), any(), any());
        verify(repository, never()).finish(any(), any(), any());
    }

    @Test
    void aReplacedPasswordAnUnavailableOptionOrAReachedCapRefusesWithoutAnInsert() {
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordEmailRepository.Locked(3, EMAIL)));
        assertThatThrownBy(() -> service.send(SCOPE, command, CLIENT))
                .isInstanceOf(AuthenticationFailedException.class);
        verifyNoInteractions(settings);

        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordEmailRepository.Locked(2, null)));
        assertThatThrownBy(() -> service.send(SCOPE, command, CLIENT))
                .isInstanceOf(PasswordEmailUnavailableException.class);
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordEmailRepository.Locked(2, EMAIL)));
        when(settings.guestPasswordEmailEnabled()).thenReturn(false);
        assertThatThrownBy(() -> service.send(SCOPE, command, CLIENT))
                .isInstanceOf(PasswordEmailUnavailableException.class);
        verify(repository, never()).attempts(any());

        when(settings.guestPasswordEmailEnabled()).thenReturn(true);
        when(repository.attempts(orderId)).thenReturn((long) GuestPasswordEmailService.CAP);
        assertThatThrownBy(() -> service.send(SCOPE, command, CLIENT)).isInstanceOf(TooManyAttemptsException.class);
        when(repository.attempts(orderId)).thenReturn((long) GuestPasswordEmailService.CAP - 1);
        assertThat(service.send(SCOPE, command, CLIENT).outcome()).isEqualTo("SENT");

        verify(repository).insert(any(), any(), anyInt(), any(), any(), any());
        verify(transport).send(any());
    }

    @Test
    void providerAnswersMapToOutcomesAndAnExceptionIsUnknown() {
        record Case(Supplier<SendResult> answer, String state) {}
        for (var mapping : new Case[] {new Case(SendResult.Accepted::new, "SENT"),
                new Case(SendResult.Rejected::new, "FAILED"), new Case(SendResult.Unavailable::new, "FAILED"),
                new Case(SendResult.Unknown::new, "UNKNOWN"), new Case(() -> null, "UNKNOWN"),
                new Case(() -> { throw new IllegalStateException("provider"); }, "UNKNOWN")}) {
            when(transport.send(any())).thenAnswer(invocation -> mapping.answer().get());
            assertThat(service.send(SCOPE, command, CLIENT)).isEqualTo(new GuestPasswordEmailService.Result(commandId,
                    mapping.state(), false));
            verify(repository).finish(commandId, mapping.state(), STORED);
            org.mockito.Mockito.clearInvocations(repository);
        }
    }

    @Test
    void aRenderFailureIsFailedWithoutACall() {
        doThrow(new IllegalStateException("missing key")).when(messages).render(anyString(), anyString());
        assertThat(service.send(SCOPE, command, CLIENT).outcome()).isEqualTo("FAILED");
        verify(repository).finish(commandId, "FAILED", STORED);
        verifyNoInteractions(transport);
    }

    @Test
    void anOutcomeThatCannotBeRecordedIsAnsweredUnknown() {
        when(repository.finish(eq(commandId), anyString(), any())).thenThrow(new IllegalStateException("db"));
        assertThat(service.send(SCOPE, command, CLIENT).outcome()).isEqualTo("UNKNOWN");
        when(repository.finish(eq(commandId), anyString(), any())).thenReturn(0);
        assertThat(service.send(SCOPE, command, CLIENT).outcome()).isEqualTo("UNKNOWN");
    }

    private static ResourceBundleMessageSource messageSource() {
        var source = new ResourceBundleMessageSource();
        source.setBasename("messages");
        return source;
    }

    // ---- Ticket 65 U-B5: the guest password email stays English, whatever the server's default language ----

    @Test
    void theGuestPasswordEmailIsTheGoldenEnglishUnderABengaliDefaultLanguage() {
        Locale saved = Locale.getDefault();
        try {
            for (boolean fallback : new boolean[] {false, true}) {
                Locale.setDefault(Locale.forLanguageTag("bn-BD"));
                var source = new ResourceBundleMessageSource();
                source.setBasename("messages");
                source.setDefaultEncoding("UTF-8");
                source.setFallbackToSystemLocale(fallback);

                var rendered = new GuestPasswordEmailMessages(source).render("MW-7K3Q-92XD", "Q7NB3XKF8MPA");

                assertThat(rendered.subject()).as("fallback " + fallback).isEqualTo("Your Medi Wish order password");
                assertThat(rendered.body()).isEqualTo("You asked us to email the password for your Medi Wish order.\n\n"
                        + "Tracking Number: MW-7K3Q-92XD\nPassword: Q7NB-3XKF-8MPA\n\n"
                        + "Use them to follow your order. Keep this password safe; we can't send it again.");
            }
        } finally {
            Locale.setDefault(saved);
        }
    }

    @Test
    void theGuestPasswordEmailRendersTheSameUnderEveryDefaultLanguage() {
        Locale saved = Locale.getDefault();
        try {
            Locale.setDefault(Locale.US);
            var english = new GuestPasswordEmailMessages(messageSource()).render(TRACKING, PASSWORD);
            for (Locale system : new Locale[] {Locale.forLanguageTag("bn-BD"), Locale.forLanguageTag("bn"),
                    Locale.FRANCE}) {
                Locale.setDefault(system);
                var rendered = new GuestPasswordEmailMessages(messageSource()).render(TRACKING, PASSWORD);
                assertThat(rendered.subject()).as(system.toString()).isEqualTo(english.subject());
                assertThat(rendered.body()).isEqualTo(english.body());
                assertThat(rendered.subject() + rendered.body()).doesNotContainPattern("[\\u0980-\\u09FF]");
            }
        } finally {
            Locale.setDefault(saved);
        }
    }
}
