package bd.mediwish.auth;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.UUID;

interface CurrentPasswordAttemptLimitRepository extends JpaRepository<CurrentPasswordAttemptLimit, UUID> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select attempt from CurrentPasswordAttemptLimit attempt where attempt.userId = :userId")
    Optional<CurrentPasswordAttemptLimit> findByIdForUpdate(@Param("userId") UUID userId);
}
