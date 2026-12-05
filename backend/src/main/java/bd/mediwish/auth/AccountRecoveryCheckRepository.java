package bd.mediwish.auth;

import bd.mediwish.auth.AccountRecoveryCheck.Method;
import bd.mediwish.auth.AccountRecoveryCheck.Outcome;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Checks and live codes; a partial unique index allows at most one live code per Customer. */
interface AccountRecoveryCheckRepository extends JpaRepository<AccountRecoveryCheck, UUID> {
    interface History {
        UUID getCheckId();
        Instant getRecordedAt();
        String getActorUsername();
        Method getMethod();
        Outcome getOutcome();
        Instant getCompletedAt();
    }

    Optional<AccountRecoveryCheck> findByCommandId(UUID commandId);

    /** Completion locks the live code after the User row. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select recovery from AccountRecoveryCheck recovery where recovery.targetUserId = :targetId and recovery.codeHash is not null")
    Optional<AccountRecoveryCheck> findLiveForTargetForUpdate(@Param("targetId") UUID targetId);

    /** The read-only overview's copy of the query above: PostgreSQL refuses FOR UPDATE in a read-only transaction. */
    @Query("select recovery from AccountRecoveryCheck recovery where recovery.targetUserId = :targetId and recovery.codeHash is not null")
    Optional<AccountRecoveryCheck> findLiveForTarget(@Param("targetId") UUID targetId);

    /** Runs before a new code's insert, which Hibernate would otherwise flush first against the live-code index. */
    @Modifying
    @Query("update AccountRecoveryCheck recovery set recovery.codeHash = null where recovery.targetUserId = :targetId and recovery.codeHash is not null")
    int endLiveCodes(@Param("targetId") UUID targetId);

    /** Newest first; the actor is left joined so a deleted actor's checks stay listed. */
    @Query("select recovery.id as checkId, recovery.occurredAt as recordedAt, actor.username as actorUsername,"
            + " recovery.method as method, recovery.outcome as outcome, recovery.completedAt as completedAt"
            + " from AccountRecoveryCheck recovery left join User actor on actor.id = recovery.actorUserId"
            + " where recovery.targetUserId = :targetId order by recovery.occurredAt desc, recovery.id desc")
    List<History> findLatestForTarget(@Param("targetId") UUID targetId, Pageable page);
}
