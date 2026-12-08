package bd.mediwish.order;

import bd.mediwish.auth.RecoveryCommandConflictException;
import bd.mediwish.order.GuestPasswordRequests.Method;
import bd.mediwish.order.GuestPasswordRequests.Outcome;
import bd.mediwish.web.StaleUpdateException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.slf4j.MDC;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.EnumSet;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Ticket 45 U1: the check order lock, replay, version, write (plan D3); a replay is secret-free and writes nothing;
 * a stale or foreign command writes nothing; a verified command replaces the verifier and audits without the
 * password; a not-verified command only audits.
 */
class GuestPasswordServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-08T05:10:02.000001789Z");
    private static final Instant STORED = Instant.parse("2026-12-08T05:10:02.000001Z");
    private final UUID orderId = UUID.randomUUID();
    private final UUID actor = UUID.randomUUID();
    private final UUID commandId = UUID.randomUUID();
    private final GuestPasswordRepository repository = mock(GuestPasswordRepository.class);
    private final PasswordEncoder passwords = mock(PasswordEncoder.class);
    private final GuestPasswordService service = new GuestPasswordService(repository, passwords,
            mock(PlatformTransactionManager.class), Clock.fixed(NOW, ZoneOffset.UTC), new SecureRandom());

    @AfterEach
    void clearMdc() {
        MDC.remove("requestId");
    }

    // U1: verified, fresh
    @Test
    void aVerifiedCommandReplacesTheVerifierAuditsAndShowsThePasswordOnce() {
        MDC.put("requestId", "req-45");
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordRepository.Lock(true, 3)));
        when(repository.findCommand(commandId)).thenReturn(Optional.empty());
        when(passwords.encode(anyString())).thenReturn("$argon2id$new");

        var result = service.regenerate(orderId, command(3, Outcome.VERIFIED, "note text"), actor);

        var canonical = ArgumentCaptor.forClass(String.class);
        verify(passwords).encode(canonical.capture());
        assertThat(result.password()).matches(GuestPasswords.FORMAT);
        assertThat(canonical.getValue()).isEqualTo(GuestPasswords.canonical(result.password()));
        assertThat(result).extracting(GuestPasswordViews.Result::commandId, GuestPasswordViews.Result::outcome,
                GuestPasswordViews.Result::recordedAt, GuestPasswordViews.Result::credentialVersion,
                GuestPasswordViews.Result::replayed)
                .containsExactly(commandId, "VERIFIED", STORED.toString(), 4, false);
        InOrder order = inOrder(passwords, repository);
        order.verify(passwords).encode(anyString());
        order.verify(repository).lock(orderId);
        order.verify(repository).findCommand(commandId);
        order.verify(repository).replaceVerifier(orderId, 3, "$argon2id$new");
        order.verify(repository).insert(commandId, orderId, actor, "ADDRESS,PRODUCTS", "VERIFIED", "note text", 3, 4,
                STORED, "req-45");
        assertThat(result.toString()).doesNotContain(result.password());
    }

    // U1: not verified
    @Test
    void aNotVerifiedCommandOnlyAuditsAndRunsNoArgon2() {
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordRepository.Lock(true, 2)));
        when(repository.findCommand(commandId)).thenReturn(Optional.empty());

        var result = service.regenerate(orderId, command(2, Outcome.NOT_VERIFIED, "could not confirm"), actor);

        assertThat(result.password()).isNull();
        assertThat(result.credentialVersion()).isEqualTo(2);
        assertThat(result.replayed()).isFalse();
        verify(passwords, never()).encode(any());
        verify(repository, never()).replaceVerifier(any(), anyInt(), any());
        verify(repository).insert(eq(commandId), eq(orderId), eq(actor), eq("ADDRESS,PRODUCTS"), eq("NOT_VERIFIED"),
                eq("could not confirm"), eq(2), isNull(), eq(STORED), isNull());
    }

    // U1: replay before the version check
    @Test
    void aReplayOfTheSameCommandIsSecretFreeEvenWithAStaleVersionAndOtherFields() {
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordRepository.Lock(true, 5)));
        when(repository.findCommand(commandId)).thenReturn(Optional.of(new GuestPasswordRepository.Recorded(orderId,
                actor, "VERIFIED", 3, 4, STORED)));
        when(passwords.encode(anyString())).thenReturn("$argon2id$discarded");

        // The retry carries the version it saw before (3, now stale) and a different note: still the same command.
        var result = service.regenerate(orderId, command(3, Outcome.VERIFIED, "different note"), actor);

        assertThat(result.replayed()).isTrue();
        assertThat(result.password()).isNull();
        assertThat(result.credentialVersion()).isEqualTo(4);
        assertThat(result.recordedAt()).isEqualTo(STORED.toString());
        verify(repository, never()).replaceVerifier(any(), anyInt(), any());
        verify(repository, never()).insert(any(), any(), any(), any(), any(), any(), anyInt(), any(), any(), any());
    }

    // U1: a not-verified replay answers its expected version
    @Test
    void aNotVerifiedReplayAnswersTheVersionItWasRecordedAt() {
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordRepository.Lock(true, 7)));
        when(repository.findCommand(commandId)).thenReturn(Optional.of(new GuestPasswordRepository.Recorded(orderId,
                actor, "NOT_VERIFIED", 6, null, STORED)));

        var result = service.regenerate(orderId, command(6, Outcome.NOT_VERIFIED, "n"), actor);

        assertThat(result.replayed()).isTrue();
        assertThat(result.credentialVersion()).isEqualTo(6);
        assertThat(result.password()).isNull();
    }

    // U1: a command id reused for another Order, actor or outcome
    @Test
    void aReusedCommandIdForAnotherOrderActorOrOutcomeIsAConflict() {
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordRepository.Lock(true, 1)));
        for (var recorded : new GuestPasswordRepository.Recorded[] {
                new GuestPasswordRepository.Recorded(UUID.randomUUID(), actor, "VERIFIED", 1, 2, STORED),
                new GuestPasswordRepository.Recorded(orderId, UUID.randomUUID(), "VERIFIED", 1, 2, STORED),
                new GuestPasswordRepository.Recorded(orderId, null, "VERIFIED", 1, 2, STORED),
                new GuestPasswordRepository.Recorded(orderId, actor, "NOT_VERIFIED", 1, null, STORED)}) {
            when(repository.findCommand(commandId)).thenReturn(Optional.of(recorded));
            assertThatThrownBy(() -> service.regenerate(orderId, command(1, Outcome.VERIFIED, "n"), actor))
                    .isInstanceOf(RecoveryCommandConflictException.class);
        }
        verify(repository, never()).replaceVerifier(any(), anyInt(), any());
        verify(repository, never()).insert(any(), any(), any(), any(), any(), any(), anyInt(), any(), any(), any());
    }

    // U1: stale version, both outcomes
    @Test
    void aMovedVersionIsStaleForBothOutcomesAndWritesNothing() {
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordRepository.Lock(true, 4)));
        when(repository.findCommand(commandId)).thenReturn(Optional.empty());
        when(passwords.encode(anyString())).thenReturn("$argon2id$discarded");
        for (Outcome outcome : Outcome.values()) {
            assertThatThrownBy(() -> service.regenerate(orderId, command(3, outcome, "n"), actor))
                    .isInstanceOf(StaleUpdateException.class);
        }
        verify(repository, never()).replaceVerifier(any(), anyInt(), any());
        verify(repository, never()).insert(any(), any(), any(), any(), any(), any(), anyInt(), any(), any(), any());
    }

    // U1: unknown and account Orders
    @Test
    void anUnknownOrAccountOrderIsNotFoundBeforeTheCommandIsRead() {
        when(repository.lock(orderId)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.regenerate(orderId, command(1, Outcome.VERIFIED, "n"), actor))
                .isInstanceOf(OrderNotFoundException.class);
        when(repository.lock(orderId)).thenReturn(Optional.of(new GuestPasswordRepository.Lock(false, 1)));
        assertThatThrownBy(() -> service.regenerate(orderId, command(1, Outcome.NOT_VERIFIED, "n"), actor))
                .isInstanceOf(OrderNotFoundException.class);
        verify(repository, never()).findCommand(any());
        verify(repository, never()).insert(any(), any(), any(), any(), any(), any(), anyInt(), any(), any(), any());
    }

    private GuestPasswordRequests.Regenerate command(int version, Outcome outcome, String note) {
        return new GuestPasswordRequests.Regenerate(commandId, version, EnumSet.of(Method.PRODUCTS, Method.ADDRESS),
                outcome, note);
    }
}
