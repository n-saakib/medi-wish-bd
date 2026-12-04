package bd.mediwish.catalog;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/** One applied catalog import, keyed by the browser's import id; read side only (writes are native queries). */
@Entity
@Table(name = "catalog_imports")
public class CatalogImport {
    @Id @Column(updatable = false) private UUID id;
    @org.hibernate.annotations.JdbcTypeCode(java.sql.Types.CHAR)
    @Column(name = "file_sha256", nullable = false, updatable = false, columnDefinition = "char(64)") private String fileSha256;
    @Column(name = "occurred_at", nullable = false, updatable = false) private Instant occurredAt;
    @Column(name = "actor_user_id", updatable = false) private UUID actorUserId;
    @Column(name = "created_count", nullable = false, updatable = false) private int createdCount;
    @Column(name = "updated_count", nullable = false, updatable = false) private int updatedCount;
    @Column(name = "unchanged_count", nullable = false, updatable = false) private int unchangedCount;
    @Column(name = "price_cells_ignored", nullable = false, updatable = false) private int priceCellsIgnored;
    @Column(name = "derived_cells_ignored", nullable = false, updatable = false) private int derivedCellsIgnored;
    @Column(name = "request_id", length = 64, updatable = false) private String requestId;

    protected CatalogImport() {}

    public UUID id() { return id; }
    public String fileSha256() { return fileSha256; }
    public int createdCount() { return createdCount; }
    public int updatedCount() { return updatedCount; }
    public int unchangedCount() { return unchangedCount; }
    public int priceCellsIgnored() { return priceCellsIgnored; }
    public int derivedCellsIgnored() { return derivedCellsIgnored; }
}
