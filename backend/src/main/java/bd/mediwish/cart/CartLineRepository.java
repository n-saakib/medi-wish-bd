package bd.mediwish.cart;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Account cart rows: {@code cart_lines} and the applied merges in {@code cart_merges}. Every query is scoped by the
 * owner's {@code user_id}. Writers hold the owner's User row lock ({@code UserRepository.findByIdForUpdate}) first.
 */
interface CartLineRepository extends JpaRepository<CartLine, CartLineId> {
    List<CartLine> findByUserIdOrderByPosition(UUID userId);

    long countByUserId(UUID userId);

    /** The last position in the User's cart, 0 when it is empty; gaps after removals are fine. */
    @Query("select coalesce(max(line.position), 0) from CartLine line where line.userId = :userId")
    int maxPosition(@Param("userId") UUID userId);

    /** A new line with no seen price; the primary key and {@code uk_cart_lines_position} guard against duplicates. */
    @Modifying
    @Query(value = """
            INSERT INTO cart_lines (user_id, product_id, quantity, position, seen_price, created_at, updated_at)
            VALUES (:userId, :productId, :quantity, :position, NULL, :now, :now)
            """, nativeQuery = true)
    int insertLine(@Param("userId") UUID userId, @Param("productId") UUID productId, @Param("quantity") int quantity,
                   @Param("position") int position, @Param("now") Instant now);

    @Modifying
    @Query("delete from CartLine line where line.userId = :userId and line.productId = :productId")
    int deleteLine(@Param("userId") UUID userId, @Param("productId") UUID productId);

    /** Empties the User's cart in one bulk statement (Ticket 25 placement); merges are kept. */
    @Modifying
    @Query("delete from CartLine line where line.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);

    /** The stored outcome JSON of an applied merge, if this User already applied {@code mergeId}. */
    @Query(value = "SELECT CAST(outcome AS text) FROM cart_merges WHERE user_id = :userId AND merge_id = :mergeId",
            nativeQuery = true)
    Optional<String> findMergeOutcome(@Param("userId") UUID userId, @Param("mergeId") UUID mergeId);

    @Modifying
    @Query(value = """
            INSERT INTO cart_merges (user_id, merge_id, outcome, applied_at)
            VALUES (:userId, :mergeId, CAST(:outcome AS jsonb), :appliedAt)
            """, nativeQuery = true)
    int insertMerge(@Param("userId") UUID userId, @Param("mergeId") UUID mergeId, @Param("outcome") String outcome,
                    @Param("appliedAt") Instant appliedAt);
}
