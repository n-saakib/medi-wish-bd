package bd.mediwish.admin;

import org.springframework.data.jpa.repository.JpaRepository;
import java.util.UUID;

/** Saves the access metadata in the same transaction as the successful read. */
public interface AdminProfileAccessRepository extends JpaRepository<AdminProfileAccess, UUID> {}
