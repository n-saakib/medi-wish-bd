package bd.mediwish.closure;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.UUID;

/**
 * Deletes a completing Customer's address book and cart: four constant statements, each scoped by the user id, in
 * foreign-key order. The cascade on {@code users} fires only when a User row is deleted, which closure never does, so
 * the rows are removed explicitly. The table names are literals here, never input. Each statement is idempotent. Runs
 * in the caller's transaction.
 */
@Component
class ClosureDataRemoval {
    private static final List<String> STATEMENTS = List.of(
            "DELETE FROM saved_address_changes WHERE user_id = :userId",
            "DELETE FROM saved_addresses WHERE user_id = :userId",
            "DELETE FROM cart_lines WHERE user_id = :userId",
            "DELETE FROM cart_merges WHERE user_id = :userId");

    private final EntityManager entities;

    ClosureDataRemoval(EntityManager entities) {
        this.entities = entities;
    }

    void deleteFor(UUID userId) {
        for (String sql : STATEMENTS) {
            entities.createNativeQuery(sql).setParameter("userId", userId).executeUpdate();
        }
    }
}
