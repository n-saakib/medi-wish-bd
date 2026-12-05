package bd.mediwish.catalog;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.UUID;

public interface CatalogImportRepository extends JpaRepository<CatalogImport, UUID> {
    /** Claims an import id; 0 when the id is already claimed (a concurrent claim waits for the other commit). */
    @Modifying
    @Query(value = "insert into catalog_imports (id, file_sha256, occurred_at, actor_user_id, request_id) "
            + "values (:id, :sha256, :now, :actor, :requestId) on conflict (id) do nothing", nativeQuery = true)
    int insertIfAbsent(@Param("id") UUID id, @Param("sha256") String sha256, @Param("actor") UUID actor,
                       @Param("now") Instant now, @Param("requestId") String requestId);

    @Query("select count(i) > 0 from CatalogImport i where i.fileSha256 = :sha256 and i.createdCount > 0")
    boolean existsCreatingImport(@Param("sha256") String sha256);

    /** Records the counts; with created > 0 the partial unique index refuses a second creating import of a file. */
    @Modifying
    @Query(value = "update catalog_imports set created_count = :created, updated_count = :updated, "
            + "unchanged_count = :unchanged, price_cells_ignored = :ignored, derived_cells_ignored = :derived "
            + "where id = :id", nativeQuery = true)
    int complete(@Param("id") UUID id, @Param("created") int created, @Param("updated") int updated,
                 @Param("unchanged") int unchanged, @Param("ignored") int ignored, @Param("derived") int derived);
}
